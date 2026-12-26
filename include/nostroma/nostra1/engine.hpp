// include/nostroma/nostra1/engine.hpp - the Nostra1 engine path (docs/OWN_MODEL_DESIGN.md, P3.4): the family's own
// path for a build compiled for a Nostra1 shape (src/nostra1).  `run` is the entry point of the `nostroma` program of
// that build; it answers --version, --geometry and --families before any GPU is touched, then runs a Nostra1 model.
#pragma once

namespace nostroma::nostra1 {

int run(int argc, char** argv);

}  // namespace nostroma::nostra1
