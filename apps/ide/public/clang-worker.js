/* global importScripts */
// Same-origin Web Worker for in-browser C++20 compilation & execution via Clang 22 WASM.
// - Lazily loads @live-codes/clang-wasm@0.3.0 from jsDelivr and caches assets in CacheStorage
//   (`pxl-ide-clang-v1`, shared with /sw.js) so subsequent runs work 100% offline.
// - Injects a virtual `<bits/stdc++.h>` header covering all standard C++20 libc++ CP headers
//   and precompiles it into `bits_stdc.pch` cached in IndexedDB (`pxl-ide-clang-pch-v1`)
//   for ~4x faster warm compiles (~0.6s instead of ~2.5s) whenever source includes `<bits/stdc++.h>`.

const CLANG_PKG_BASE = "https://cdn.jsdelivr.net/npm/@live-codes/clang-wasm@0.3.0/";
const CLANG_TOOLCHAIN_SCRIPT = `${CLANG_PKG_BASE}dist/clang-wasm-toolchain.global.js`;
const CLANG_ASSETS_BASE = `${CLANG_PKG_BASE}assets/`;
const CLANG_CACHE_NAME = "pxl-ide-clang-v1";

const PCH_DB_NAME = "pxl-ide-clang-pch-v1";
const PCH_STORE_NAME = "pch";
const PCH_CACHE_KEY = "bits-stdc-clang-22.1.8-gnu++20-O2-v1";
const PCH_MEMFS_PATH = "bits_stdc.pch";
const BITS_MEMFS_PATH = "include/c++/v1/bits/stdc++.h";

const BITS_STDC_HEADER = `#pragma once
// Synthetic <bits/stdc++.h> for PXL IDE in-browser Clang 22 WASM (libc++ / wasm32-wasi).
#include <algorithm>
#include <any>
#include <array>
#include <bit>
#include <bitset>
#include <cassert>
#include <cctype>
#include <cerrno>
#include <cfloat>
#include <charconv>
#include <chrono>
#include <cinttypes>
#include <climits>
#include <cmath>
#include <compare>
#include <complex>
#include <concepts>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <ctime>
#include <deque>
#include <exception>
#include <functional>
#include <initializer_list>
#include <iomanip>
#include <ios>
#include <iosfwd>
#include <iostream>
#include <istream>
#include <iterator>
#include <limits>
#include <list>
#include <map>
#include <memory>
#include <numbers>
#include <numeric>
#include <optional>
#include <ostream>
#include <queue>
#include <random>
#include <ranges>
#include <set>
#include <span>
#include <sstream>
#include <stack>
#include <stdexcept>
#include <streambuf>
#include <string>
#include <string_view>
#include <tuple>
#include <type_traits>
#include <unordered_map>
#include <unordered_set>
#include <utility>
#include <valarray>
#include <variant>
#include <vector>
`;

// Wrap self.fetch so Clang asset requests always check/populate `pxl-ide-clang-v1`
// even before the Service Worker claims the tab or in dev mode.
const nativeFetch = self.fetch.bind(self);
self.fetch = async (input, init) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input?.url || "";
  if (url.startsWith(CLANG_PKG_BASE) && typeof caches !== "undefined") {
    try {
      const cache = await caches.open(CLANG_CACHE_NAME);
      const hit = await cache.match(url);
      if (hit) return hit;
      const res = await nativeFetch(input, init);
      if (res && res.ok) {
        cache.put(url, res.clone()).catch(() => {});
      }
      return res;
    } catch {
      // fall through to nativeFetch
    }
  }
  return nativeFetch(input, init);
};

function openPchDb() {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(PCH_DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(PCH_STORE_NAME)) {
          db.createObjectStore(PCH_STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function readCachedPch() {
  const db = await openPchDb();
  if (!db) return null;
  return new Promise((resolve) => {
    let settled = false;
    const finish = (val) => {
      if (settled) return;
      settled = true;
      try {
        db.close();
      } catch {}
      resolve(val);
    };
    try {
      const tx = db.transaction(PCH_STORE_NAME, "readonly");
      const req = tx.objectStore(PCH_STORE_NAME).get(PCH_CACHE_KEY);
      req.onsuccess = () => {
        const val = req.result;
        if (val instanceof Uint8Array && val.byteLength > 0) finish(val);
        else if (val instanceof ArrayBuffer && val.byteLength > 0) finish(new Uint8Array(val));
        else finish(null);
      };
      req.onerror = () => finish(null);
      tx.onabort = () => finish(null);
    } catch {
      finish(null);
    }
  });
}

async function writeCachedPch(bytes) {
  const db = await openPchDb();
  if (!db) return;
  return new Promise((resolve) => {
    const finish = () => {
      try {
        db.close();
      } catch {}
      resolve();
    };
    try {
      const tx = db.transaction(PCH_STORE_NAME, "readwrite");
      tx.objectStore(PCH_STORE_NAME).put(bytes, PCH_CACHE_KEY);
      tx.oncomplete = finish;
      tx.onerror = finish;
      tx.onabort = finish;
    } catch {
      finish();
    }
  });
}

async function deleteCachedPch() {
  const db = await openPchDb();
  if (!db) return;
  return new Promise((resolve) => {
    const finish = () => {
      try {
        db.close();
      } catch {}
      resolve();
    };
    try {
      const tx = db.transaction(PCH_STORE_NAME, "readwrite");
      tx.objectStore(PCH_STORE_NAME).delete(PCH_CACHE_KEY);
      tx.oncomplete = finish;
      tx.onerror = finish;
      tx.onabort = finish;
    } catch {
      finish();
    }
  });
}

async function loadToolchainBundle() {
  if (self.clangWasmToolchain) return;
  // Pre-populate CacheStorage (shared with /sw.js) before importScripts so offline reloads always hit cache.
  if (typeof caches !== "undefined") {
    try {
      const cache = await caches.open(CLANG_CACHE_NAME);
      const cached = await cache.match(CLANG_TOOLCHAIN_SCRIPT);
      if (!cached) {
        const res = await nativeFetch(CLANG_TOOLCHAIN_SCRIPT);
        if (res.ok) await cache.put(CLANG_TOOLCHAIN_SCRIPT, res.clone()).catch(() => {});
      }
    } catch {
      // Offline or CacheStorage unavailable — importScripts will still hit /sw.js cache if present.
    }
  }
  importScripts(CLANG_TOOLCHAIN_SCRIPT);
}

let statePromise = null;
let sharedState = null;

function broadcastProgress(stage, fraction) {
  self.postMessage({ type: "progress", stage, fraction });
}

async function ensureReady() {
  if (statePromise) return statePromise;

  statePromise = (async () => {
    try {
      broadcastProgress("downloading", 0.05);
      await loadToolchainBundle();
      if (!self.clangWasmToolchain?.createToolchain) {
        throw new Error("Failed to load Clang WASM toolchain script.");
      }

      const toolchain = await self.clangWasmToolchain.createToolchain({
        baseUrl: CLANG_ASSETS_BASE,
        onProgress: (fraction) => {
          broadcastProgress("downloading", Math.min(0.85, 0.05 + fraction * 0.8));
        },
      });

      // Install synthetic <bits/stdc++.h> into memfs sysroot.
      toolchain.addFile(BITS_MEMFS_PATH, BITS_STDC_HEADER);

      // Load or build precompiled header (bits_stdc.pch) for fast CP compiles.
      const rt = toolchain.runtime;
      let hasPch = false;
      const cachedPch = await readCachedPch();
      if (cachedPch) {
        try {
          rt.memfs.addFile(PCH_MEMFS_PATH, cachedPch);
          hasPch = true;
        } catch {
          hasPch = false;
          void deleteCachedPch();
        }
      }

      if (!hasPch) {
        broadcastProgress("pch", 0.9);
        try {
          const clangMod = await rt.getModule(rt.assetUrls.clang);
          const resDir = rt.compilerConfig?.resourceDir || "/lib/clang/22";
          rt.memfs.addFile(PCH_MEMFS_PATH, new Uint8Array(0));
          const pchOut = await toolchain.captureCompilerOutput(async () => {
            await rt.run(
              clangMod,
              true,
              "clang",
              "-cc1",
              "-triple",
              "wasm32-wasi",
              "-emit-pch",
              "-disable-free",
              "-isysroot",
              "/",
              "-resource-dir",
              resDir,
              "-internal-isystem",
              "/include/c++/v1",
              "-internal-isystem",
              `${resDir}/include`,
              "-internal-isystem",
              "/include",
              "-internal-isystem",
              "/include/wasm32-wasi",
              "-ferror-limit",
              "19",
              "-O2",
              "-o",
              PCH_MEMFS_PATH,
              "-x",
              "c++-header",
              BITS_MEMFS_PATH,
              "-fgnuc-version=4.2.1",
              "-std=gnu++20",
            );
          });
          const diags = self.clangWasmToolchain.compilerDiagnostics(pchOut.raw);
          const pchBytes = Uint8Array.from(rt.memfs.getFileContents(PCH_MEMFS_PATH));
          if (!pchOut.error && diags.length === 0 && pchBytes.byteLength > 0) {
            hasPch = true;
            await writeCachedPch(pchBytes);
          }
        } catch {
          hasPch = false;
        }
      }

      broadcastProgress("ready", 1);
      sharedState = { toolchain, hasPch };
      return sharedState;
    } catch (err) {
      statePromise = null;
      sharedState = null;
      throw err;
    }
  })();

  return statePromise;
}

function makeStdinReader(str) {
  let done = false;
  return () => {
    if (done) return null;
    done = true;
    return str;
  };
}

/**
 * Only pre-include `bits_stdc.pch` when the program explicitly includes `<bits/stdc++.h>`
 * and has no `#define`/`#undef` directives before that include. Avoids polluting plain
 * `<iostream>` programs (where extra STL symbols could clash with `using namespace std;`).
 */
function shouldUsePchForCode(code, hasPch) {
  if (!hasPch) return false;
  const match = /^\s*#\s*include\s*[<"]bits\/stdc\+\+\.h[>"]/m.exec(code);
  if (!match) return false;
  const beforeBits = code.slice(0, match.index);
  if (/^\s*#\s*(?:define|undef)\b/m.test(beforeBits)) return false;
  return true;
}

self.onmessage = async (e) => {
  const { id, action } = e.data;

  if (action === "warm") {
    try {
      const state = await ensureReady();
      self.postMessage({ id, type: "warmed", ok: true, hasPch: state.hasPch });
    } catch (err) {
      self.postMessage({ id, type: "warmed", ok: false, error: String(err) });
    }
    return;
  }

  if (action !== "run") return;

  const { code, inputs, maxOut } = e.data;
  try {
    const state = await ensureReady();
    const { toolchain } = state;
    self.postMessage({ id, type: "ready" });

    const rt = toolchain.runtime;
    const defaultArgs = self.clangWasmToolchain.CLANG_DRIVER_DEFAULT_ARGS || ["-fgnuc-version=4.2.1"];
    const baseCompileArgs = [...defaultArgs, "-std=gnu++20", "-O2"];
    const tryPch = shouldUsePchForCode(code, state.hasPch);

    const compileAndLink = async (usePch) => {
      const args = usePch ? [...baseCompileArgs, "-include-pch", PCH_MEMFS_PATH] : baseCompileArgs;
      const t0 = performance.now();
      const out = await toolchain.captureCompilerOutput(async () => {
        await rt.compile({
          input: "main.cpp",
          code,
          obj: "main.o",
          language: "C++",
          compileArgs: args,
        });
        await rt.link(["main.o"], "main.wasm");
      });
      const compileMs = Math.round(performance.now() - t0);
      const diags = self.clangWasmToolchain.compilerDiagnostics(out.raw);
      return { error: out.error, diags, compileMs };
    };

    let build = await compileAndLink(tryPch);
    // If PCH compile failed for a PCH/corrupt-cache reason, evict cached PCH and retry cleanly without PCH.
    if (build.error && tryPch) {
      const diagText = build.diags.join("\n");
      if (/pch|precompiled|module file|bits_stdc|malformed|AST file/i.test(diagText)) {
        state.hasPch = false;
        void deleteCachedPch();
        build = await compileAndLink(false);
      }
    }

    if (build.error) {
      const compileMsg = build.diags.length
        ? build.diags.join("\n").slice(0, 12000)
        : String(build.error?.message || build.error || "Compilation failed.");
      self.postMessage({
        id,
        type: "result",
        ok: true,
        compileError: true,
        compile: compileMsg,
        compileMs: build.compileMs,
        runs: [],
      });
      return;
    }

    const wasmBytes = Uint8Array.from(rt.memfs.getFileContents("main.wasm"));
    const wasmModule = await WebAssembly.compile(wasmBytes);
    self.postMessage({ id, type: "compiled", compileMs: build.compileMs });

    const testInputs = Array.isArray(inputs) && inputs.length > 0 ? inputs : [{ input: "" }];
    const runs = [];
    for (let i = 0; i < testInputs.length; i++) {
      const tc = testInputs[i];
      const tStart = performance.now();
      let runItem;
      try {
        const res = await toolchain.execute(
          {
            target: "wasm32-wasi",
            format: "wasi-core-wasm",
            fileName: "main.wasm",
            bytes: wasmBytes,
            wasm: wasmModule,
          },
          { stdin: makeStdinReader(typeof tc.input === "string" ? tc.input : "") },
        );
        const ms = Math.round(performance.now() - tStart);
        const rawOut = typeof res.stdout === "string" ? res.stdout : "";
        const truncated = rawOut.length > maxOut;
        const stdout = truncated ? rawOut.slice(0, maxOut) : rawOut;
        const stderr = typeof res.stderr === "string" ? res.stderr.slice(0, 8000) : "";
        const exitCode = typeof res.exitCode === "number" ? res.exitCode : 0;
        runItem = { stdout, stderr, exitCode, ms, truncated, expected: tc.expected };
      } catch (runErr) {
        const ms = Math.round(performance.now() - tStart);
        runItem = {
          stdout: "",
          stderr: String(runErr?.message || runErr || "Runtime error").slice(0, 8000),
          exitCode: 1,
          ms,
          truncated: false,
          expected: tc.expected,
        };
      }
      runs.push(runItem);
      self.postMessage({ id, type: "test-result", index: i, run: runItem });
    }

    self.postMessage({
      id,
      type: "result",
      ok: true,
      compileError: false,
      compile: "",
      compileMs: build.compileMs,
      runs,
    });
  } catch (err) {
    self.postMessage({ id, type: "result", ok: false, initError: String(err) });
  }
};
