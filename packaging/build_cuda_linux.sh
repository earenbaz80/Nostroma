#!/bin/sh
# Build the Linux CUDA engine package for the release feed.
#
#   VARIANT=cuda12 packaging/build_cuda_linux.sh     # CUDA 12.9: GTX 10 (Pascal), Tesla P100, V100, and the newer cards up to sm_89
#   VARIANT=cuda13 packaging/build_cuda_linux.sh     # CUDA 13: RTX 20 and newer (sm_75 .. sm_120)
#   SHAPE=q4_lite packaging/build_cuda_linux.sh      # the engine of a model shape, its own component (packaging/shape_build.sh)
#   COMMIT=<hex> packaging/build_cuda_linux.sh       # source commit recorded in BUILD.json (default: git rev-parse HEAD)
#
# Run it on a Linux x86_64 box with the CUDA toolkit of that variant on PATH (nvcc) and a Python 3 venv with requirements.txt and
# requirements-build.txt. ggml comes from the vendored third_party/nostroma-ggml: nothing is downloaded. NOSTROMA_GGML_DIR=<llama.cpp checkout>
# builds from that checkout instead (an override, kept for two releases).
# The package lands in $OUT (default ./out-engine-<variant>). Nothing is uploaded.
#
# The cuda12 package is the one the feed and docs/DOCKER.md offer to Pascal and Volta cards, so it needs machine code for sm_60,
# sm_61 and sm_70 and the -DNOSTROMA_EXPERIMENTAL_SM60=ON build (#3503: the 0.2.1 package had sm_75 / 86 / 89 only, and a P100
# container restarted in a loop with "this PC's GPU is sm_60"). packaging/package_engine.py refuses a cuda12 package without them.
set -eu
variant=${VARIANT:-cuda13}
repo=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd -P)
case "$variant" in
  cuda12) archs=${ARCHS:-60;61;70;75;80;86;89}; mindriver=575.51; sm60=ON ;;
  cuda13) archs=${ARCHS:-75;86;89;120}; mindriver=580.65; sm60=OFF ;;
  *) echo "build_cuda_linux.sh: VARIANT must be cuda12 or cuda13" >&2; exit 2 ;;
esac
out=${OUT:-$repo/out-engine-$variant}
build=${BUILD:-$repo/build-$variant}
py=${PYTHON:-python3}
cudafull=$(nvcc --version | sed -n 's/.*release \([0-9][0-9]*\.[0-9][0-9]*\).*/\1/p' | head -1)
case "$variant:$cudafull" in
  cuda12:12.*|cuda13:13.*) ;;
  *) echo "build_cuda_linux.sh: $variant needs the matching CUDA toolkit; nvcc here is ${cudafull:-missing}" >&2; exit 2 ;;
esac

real=""; for a in $(echo "$archs" | tr ';,' '  '); do real="$real;${a}-real"; done; real=${real#;}
last=$(echo "$archs" | tr ';,' '  ' | awk '{print $NF}')
cd "$repo"
commit=${COMMIT:-$(git rev-parse HEAD 2>/dev/null || true)}
case "$commit" in
  ""|*[!0-9a-f]*) echo "build_cuda_linux.sh: set COMMIT=<hex> (no git commit found here)" >&2; exit 2 ;;
esac
if [ "${#commit}" -lt 12 ] || [ "${#commit}" -gt 40 ]; then
  echo "build_cuda_linux.sh: COMMIT must be 12 to 40 hex digits" >&2; exit 2
fi
commit12=$(printf '%.12s' "$commit")
ggml=""; [ -z "${NOSTROMA_GGML_DIR:-}" ] || ggml="-DNOSTROMA_GGML_DIR=$NOSTROMA_GGML_DIR"
. "$repo/packaging/shape_build.sh"; shape_setup "$repo"
# NOSTROMA_CMAKE_EXTRA: more configure arguments for the engine build, e.g. the model shape of a new family:
#   NOSTROMA_CMAKE_EXTRA="-DNOSTROMA_GEOMETRY_FILE=/abs/path/geometry.hpp"   (or -DNOSTROMA_GEOMETRY=<name>)
# The engine links the CUDA runtime statically by default (CMake's default), so the package carries no libcudart file.
# NOSTROMA_CUDA_RUNTIME_SHARED=1 links it shared instead: libcudart.so.13 (cuda13) or libcudart.so.12 (cuda12) is
# then a DT_NEEDED entry and packaging/collect_libs.py copies it with the other libraries. That variant is for measuring
# the shared runtime; nostroma_kq keeps Static.
cudart=""
[ -z "${NOSTROMA_CUDA_RUNTIME_SHARED:-}" ] || cudart="-DCMAKE_CUDA_RUNTIME_LIBRARY=Shared"
# shellcheck disable=SC2086
cmake -G Ninja -S . -B "$build" -DCMAKE_BUILD_TYPE=Release -DNOSTROMA_ENABLE_CUDA=ON -DNOSTROMA_BUILD_TESTS=OFF \
    -DNOSTROMA_EXPERIMENTAL_SM60=$sm60 -DNOSTROMA_NATIVE_EXPERTS=ON -DNOSTROMA_PORTABLE=ON -DNOSTROMA_Q6K_EXPERTS=ON -DNOSTROMA_MMQ_KQUANTS=ON \
    -DNOSTROMA_MMQ=OFF "-DCMAKE_CUDA_ARCHITECTURES=${real};${last}-virtual" $cudart \
    $ggml ${NOSTROMA_CMAKE_EXTRA:-} $shape_cmake
# without llama.cpp's MMQ (named here: a build folder configured before keeps ON in its cache); nostroma_kq (libnostroma_kq.so) exists only
# in a build with it: NOSTROMA_CMAKE_EXTRA=-DNOSTROMA_MMQ=ON packages the old path (A/B)
. "$repo/packaging/engine_targets.sh"
targets=$(engine_targets cmake "$build")
# shellcheck disable=SC2086
cmake --build "$build" --target $targets -j "$(nproc)"

# The picture reader is built for the SAME architectures as the engine (#3669: a reader reused from an older build had no sm_60, and on
# a Pascal card the engine ran while the reader died with "device kernel image is invalid"). BUILD_VISION=0 ships a text-only package.
vision_dir=${BUILD_VISION_DIR:-$repo/build-vision-$variant}
if [ "${BUILD_VISION:-1}" = 1 ]; then
  # nostroma-vision builds from the vendored third_party/nostroma-llama (llama, mtmd, ggml at the pin); NOSTROMA_GGML_DIR=<llama.cpp checkout> overrides it
  vision_llama=""; [ -z "${NOSTROMA_GGML_DIR:-}" ] || vision_llama="-DLLAMA_DIR=$NOSTROMA_GGML_DIR"
  # shellcheck disable=SC2086
  cmake -G Ninja -S tools/vision -B "$vision_dir" -DCMAKE_BUILD_TYPE=Release $vision_llama \
      -DNOSTROMA_VISION_CUDA=ON -DNOSTROMA_PORTABLE=ON -DGGML_CUDA_NCCL=OFF "-DCMAKE_CUDA_ARCHITECTURES=${real};${last}-virtual"
  cmake --build "$vision_dir" --target nostroma-vision -j "$(nproc)"
fi

ver=$(sed -n 's/^[[:space:]]*project([^)]*VERSION[[:space:]]*\([0-9][0-9.]*\).*/\1/p' CMakeLists.txt | head -1)
stage=$(mktemp -d "${TMPDIR:-/tmp}/nostroma-engine-stage.XXXXXX")
trap 'rm -rf "$stage"' EXIT
cp "$build/nostroma" "$stage/"
[ -f "$build/libnostroma_kq.so" ] && cp "$build/libnostroma_kq.so" "$stage/"
vision_json=""
if [ -f "$vision_dir/bin/nostroma-vision" ]; then
  cp "$vision_dir/bin/nostroma-vision" "$stage/"
  vision_json=", \"vision_archs\": \"$archs\""        # package_engine.py refuses a reader whose archs do not cover the engine's
fi
echo "{\"version\": \"$ver\", \"source\": \"packaging/build_cuda_linux.sh\", \"commit\": \"$commit12\", \"archs\": \"$archs\", \"cuda\": \"$cudafull\", \"portable\": true$vision_json}" > "$stage/BUILD.json"
"$py" packaging/collect_libs.py --binary "$build/nostroma" --search /usr/local/cuda/lib64 --out "$stage" --also 'libcublasLt.so*'
shape_check env LD_LIBRARY_PATH="$stage" "$stage/nostroma"
# A shape package needs the Control that knows shape engines, as on Windows (packaging/build_cuda_windows.py).
min_runtime=""
[ -z "${SHAPE:-}" ] || min_runtime="--min-runtime $ver"
arch_args=""; for a in $(echo "$archs" | tr ';,' '  '); do arch_args="$arch_args --arch sm_$a"; done
mkdir -p "$out"
# shellcheck disable=SC2086
"$py" packaging/package_engine.py --src "$stage" --backend cuda --version "$ver" --out "$out" $arch_args --arch "compute_$last" \
    --min-driver nvidia=$mindriver --variant "$variant" --platform linux-x86_64 --build-id "release-${ver}-${variant}-${cudafull}" \
    --include SYSTEM-LIBS.txt --include 'libnostroma_kq*' $shape_pkg $min_runtime
for d in "$out"/*/; do "$py" packaging/package_engine.py --verify "$d"; "$py" packaging/binary_deps.py "$d"; done
echo "built: $out"
