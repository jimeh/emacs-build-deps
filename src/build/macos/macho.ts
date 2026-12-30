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

const architectures = new Map([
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
  const version = (offset: number, parts: 2 | 3) => {
    const value = u32(offset);
    return [value >>> 16, (value >>> 8) & 0xff, value & 0xff].slice(0, parts).join(".");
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
        result.currentVersion = version(offset + 16, 3);
        result.compatibilityVersion = version(offset + 20, 3);
        break;
      case command.loadDylib:
      case command.loadWeakDylib:
      case command.reexportDylib:
      case command.lazyLoadDylib:
      case command.loadUpwardDylib:
        result.loads.push({
          path: string(),
          compatibilityVersion: version(offset + 20, 3),
        });
        break;
      case command.rpath:
        result.rpaths.push(string());
        break;
      case command.buildVersion:
        result.platform = u32(offset + 8);
        result.minimumOs = version(offset + 12, 2);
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
