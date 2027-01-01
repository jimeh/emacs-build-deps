import { expect, test } from "bun:test";
import { join } from "node:path";
import { writeNotices } from "../src/build/notices.ts";
import { temporaryDirectory, writeFiles } from "./helpers.ts";

test("writes each comment about copyright once", async () => {
  const source = await temporaryDirectory();
  await writeFiles(source, {
    "src/a.c": "/* Copyright 2001 One */\nint a;\n/* Copyright 2002 Two */",
    "src/deep/b.h": "/*\n * Copyright 2001 One\n */",
    "lib/c.cc": "// Copyright 2003 Three\n",
    "other/d.c": "/* Copyright 2004 Four */",
  });
  await writeNotices(["lib", "src"], source);
  const notices = await Bun.file(join(source, "NOTICES.txt")).text();
  expect(notices.match(/Copyright \d+ \w+/g)).toEqual([
    "Copyright 2003 Three",
    "Copyright 2001 One",
    "Copyright 2002 Two",
  ]);
});

test("stops if the code of a package names no owner", async () => {
  const source = await temporaryDirectory();
  await writeFiles(source, { "src/a.c": "int a;" });
  await expect(writeNotices(["src"], source)).rejects.toThrow("no copyright in src");
});
