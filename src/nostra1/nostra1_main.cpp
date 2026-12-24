// src/nostra1/nostra1_main.cpp - the `nostroma` program of a Nostra1 shape build (-DNOSTROMA_GEOMETRY=nostra1_tiny):
// the family switch for that build is in nostroma::nostra1::run (a Nostra1 file runs on the forward pass of
// nostra1_engine.cu; any other architecture is refused with a plain message).
#include "nostroma/nostra1/engine.hpp"

int main(int argc, char** argv) { return nostroma::nostra1::run(argc, argv); }
