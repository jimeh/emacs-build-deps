import { capture } from "../run.ts";

// Reads the parts of Mach-O files that the checks need. The symbol table names
// the exact library of each import, which the output of nm shortens.

export interface MachO {
  arch: string;
  /** False for a flat namespace, where any library can provide a symbol. */
  twoLevelNamespace: boolean;
  installName: string | undefined;
  currentVersion: string;
  compatibilityVersion: string;
  /** The libraries in the order of the load commands. */
  loads: { path: string; compatibilityVersion: string }[];
  rpaths: string[];
  platform: number | undefined;
  /** Such as 12.0, or 12.0.1 if the third number is not 0. */
  minimumOs: string | undefined;
  exports: string[];
  imports: {
    symbol: string;
    /** The path of the library, or why there is none. */
    library: string | { missing: string };
  }[];
}

export const macosPlatform = 1;

const command = {
  symbolTable: 0x2,
  loadDylib: 0xc,
  idDylib: 0xd,
  loadWeakDylib: 0x80000018,
  rpath: 0x8000001c,
  reexportDylib: 0x8000001f,
  lazyLoadDylib: 0x20,
  loadUpwardDylib: 0x80000023,
  buildVersion: 0x32,
};

/** The names of the CPU types. */
export const architectures = new Map([
  [0x0100000c, "arm64"],
  [0x01000007, "x86_64"],
]);

// Library numbers of an import that do not count load commands.
const specialLibraries = new Map([
  [0x00, "the file itself"],
  [0xfd, "weak lookup"],
  [0xfe, "dynamic lookup"],
  [0xff, "the main program"],
]);

export async function readMachO(file: string): Promise<MachO> {
  const bytes = await Bun.file(file).bytes();
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u32 = (offset: number) => view.getUint32(offset, true);
  const text = (offset: number) =>
    new TextDecoder().decode(bytes.subarray(offset, bytes.indexOf(0, offset)));
  const version = (offset: number) => {
    const value = u32(offset);
    return [value >>> 16, (value >>> 8) & 0xff, value & 0xff].join(".");
  };

  // Only 64-bit files for one architecture. Universal files begin differently.
  if (bytes.length < 32 || u32(0) !== 0xfeedfacf) {
    throw new Error(`${file} is not a Mach-O file for one architecture`);
  }
  const result: MachO = {
    arch: architectures.get(u32(4)) ?? `CPU type ${u32(4)}`,
    twoLevelNamespace: (u32(24) & 0x80) !== 0,
    installName: undefined,
    currentVersion: "",
    compatibilityVersion: "",
    loads: [],
    rpaths: [],
    platform: undefined,
    minimumOs: undefined,
    exports: [],
    imports: [],
  };

  let symbolTable: number | undefined;
  let offset = 32;
  for (let i = 0; i < u32(16); i++) {
    // Strings begin after a number of bytes that the command has at 8.
    const string = () => text(offset + u32(offset + 8));
    switch (u32(offset)) {
      case command.idDylib:
        result.installName = string();
        result.currentVersion = version(offset + 16);
        result.compatibilityVersion = version(offset + 20);
        break;
      case command.loadDylib:
      case command.loadWeakDylib:
      case command.reexportDylib:
      case command.lazyLoadDylib:
      case command.loadUpwardDylib:
        result.loads.push({
          path: string(),
          compatibilityVersion: version(offset + 20),
        });
        break;
      case command.rpath:
        result.rpaths.push(string());
        break;
      case command.buildVersion:
        result.platform = u32(offset + 8);
        result.minimumOs = version(offset + 12).replace(/\.0$/, "");
        break;
      case command.symbolTable:
        symbolTable = offset;
        break;
    }
    offset += u32(offset + 4);
  }
  if (symbolTable === undefined) throw new Error(`${file} has no symbols`);

  const strings = u32(symbolTable + 16);
  for (let i = 0; i < u32(symbolTable + 12); i++) {
    const entry = u32(symbolTable + 8) + i * 16;
    const type = view.getUint8(entry + 4);
    const isDebugging = (type & 0xe0) !== 0;
    const isPrivate = (type & 0x10) !== 0;
    const isExternal = (type & 0x01) !== 0;
    if (isDebugging || isPrivate || !isExternal) continue;
    const symbol = text(strings + u32(entry));
    if ((type & 0x0e) !== 0) {
      result.exports.push(symbol);
      continue;
    }
    // Numbers above the special ones do not occur with so few libraries.
    const library = view.getUint16(entry + 6, true) >>> 8;
    result.imports.push({
      symbol,
      library: result.loads[library - 1]?.path ?? {
        missing: specialLibraries.get(library) ?? `library ${library}`,
      },
    });
  }
  result.exports.sort();
  return result;
}

/**
 * The symbols that the dynamic linker binds when it loads the file. Tools such as
 * strip can remove an import from the symbol table while its binding stays.
 *
 * This reads the fixups, because `dyld_info -imports` takes the imports of older
 * formats from the symbol table too.
 */
export async function readBindings(
  file: string,
  env: Readonly<Record<string, string>>,
): Promise<Set<string>> {
  const output = await capture(["dyld_info", "-fixups", file], { env });
  const fail = (text: string): never => {
    throw new Error(`cannot understand what dyld_info says about ${file}: ${text}`);
  };
  const [, columns, ...lines] = output.slice(output.indexOf("-fixups:")).split("\n");
  if (columns?.trim().split(/\s+/).join(" ") !== "segment section address type target") {
    fail(output);
  }
  const symbols = new Set<string>();
  for (const line of lines) {
    // For example: __DATA __data 0x00004000 bind libSystem/_puts [weak-import]
    const [, type, target] = /^\s+\S+\s+\S+\s+0x[0-9A-Fa-f]+\s+(\S+)\s+(\S.*)$/.exec(line) ?? [];
    if (type?.endsWith("rebase")) continue;
    const [, symbol] = /^[^/]+\/(\S+)/.exec(target ?? "") ?? [];
    if (!type?.endsWith("bind") || !symbol) return fail(line);
    symbols.add(symbol);
  }
  return symbols;
}
