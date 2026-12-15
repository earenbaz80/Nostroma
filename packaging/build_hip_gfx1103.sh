#!/bin/bash
# Linux HIP engine package for the Radeon 780M (gfx1103), built on the mini PC (P2006). Needs the source tree as $HOME/split-tq/tq3-src.tar.gz
# (git archive; ggml is its vendored third_party/nostroma-ggml) and the TheRock gfx110X-all SDK at $HOME/nostroma-poc/rocm/install; edit the paths for another box.
# ROCm = TheRock gfx110X-all SDK of ~/nostroma-poc (as the earlier P2006 builds). Shared box lock for the build; nice.
R=$HOME/split-tq
S=$R/build.status
st() { echo "$* $(date +%T)" >> $S; }
SDK=$HOME/nostroma-poc/rocm/install
export ROCM_PATH=$SDK HIP_PATH=$SDK HIP_PLATFORM=amd
export PATH=$SDK/bin:$SDK/lib/llvm/bin:$PATH
export LD_LIBRARY_PATH=$SDK/lib:$SDK/lib/rocm_sysdeps/lib:$SDK/lib/llvm/lib:${LD_LIBRARY_PATH:-}
mkdir -p $R; cd $R || exit 1
: > $S
st "start"
rm -rf src stage components; mkdir src; tar xzf $R/tq3-src.tar.gz -C src
cd src
cmake -S . -B b1103 -G Ninja -DCMAKE_BUILD_TYPE=Release -DNOSTROMA_ENABLE_HIP=ON -DNOSTROMA_ENABLE_CUDA=OFF -DNOSTROMA_PREFILL_MMQ=ON -DNOSTROMA_BUILD_TESTS=OFF -DNOSTROMA_PORTABLE=ON \
  -DNOSTROMA_MMQ=OFF -DCMAKE_HIP_ARCHITECTURES=gfx1103 \
  -DCMAKE_HIP_COMPILER=$SDK/lib/llvm/bin/clang++ -DCMAKE_HIP_COMPILER_ROCM_ROOT=$SDK \
  "-DCMAKE_PREFIX_PATH=$SDK;$SDK/lib/rocm_sysdeps;$SDK/lib/llvm" \
  "-DCMAKE_HIP_FLAGS=--rocm-path=$SDK --rocm-device-lib-path=$SDK/lib/llvm/amdgcn/bitcode" > $R/cfg.log 2>&1
st "configured rc=$?"
flock -s $HOME/gpu.lock nice -n 10 cmake --build b1103 --target nostroma -j 8 > $R/build.log 2>&1
st "built rc=$?"
[ -x b1103/nostroma ] || { st "ABORT no exe"; tail -5 $R/build.log >> $S; exit 1; }
STAGE=$R/stage; mkdir -p $STAGE
cp b1103/nostroma $STAGE/
# no ROCm version is typed into BUILD.json: the tree has no gfx110X-all 7.14.1 (setup.py pins gfx110X-all at
# 7.10.0a20251121; the 7.14.1 dist is gfx1151's). RADEON_780M.md's numbers come from a ROCm 10.1 hand build
echo '{"version": "0.1.45", "source": "f-split-tq 322e3fdfb", "archs": ["gfx1103"], "rocm": "TheRock gfx110X-all", "portable": true, "experimental": "Radeon 780M, unvalidated; GPU resets seen (notes-minipc.md)"}' > $STAGE/BUILD.json
python3 packaging/collect_libs.py --binary b1103/nostroma --search $SDK/lib --search $SDK/lib/rocm_sysdeps/lib --search $SDK/lib/llvm/lib \
  --also 'libamd_comgr.so*' --also 'libhiprtc*.so*' --out $STAGE \
  --data $SDK/lib/rocblas/library=rocblas/library --data $SDK/lib/hipblaslt/library=hipblaslt/library --data-arch gfx1103 > $R/collect.log 2>&1
st "collected rc=$?"
python3 packaging/stage_tuning.py --stage $STAGE --archs gfx1103 --rocm $SDK >> $R/stage_tuning.log 2>&1   # hipblaslt_version in BUILD.json + the matching tuning table
st "tuning tables rc=$?: $(tail -n 1 $R/stage_tuning.log)"
mkdir -p $R/components/engine
python3 packaging/package_engine.py --src $STAGE --backend hip --version 0.1.45 --out $R/components/engine \
  --arch gfx1103 --build-id 322e3fdfb+rocm-gfx110X --tree > $R/package.log 2>&1
st "packaged rc=$?"
cat $R/package.log >> $S
st "BUILD-DONE"
