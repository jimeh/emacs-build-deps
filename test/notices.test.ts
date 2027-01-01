import { expect, test } from "bun:test";
import { join } from "node:path";
import { readNotices, writeNotices } from "../src/build/notices.ts";
import { temporaryDirectory, writeFiles } from "./helpers.ts";

test("finds the license files and the comments about copyright in all files", async () => {
  const directory = await temporaryDirectory();
  const lines = "// Copyright 2015 Owner\n// More about the license";
  await writeFiles(directory, {
    "a.rs": `${lines}\n\n// About the code\n`,
    "b.rs": `use a;\n  ${lines.replace("\n", "\n  ")}\n`,
    "c.cc": "// Copyright 2016 Windows\r\n// Its license\r\nint c;\r\n",
    "d.S": "; (c) 2017 Assembler",
    "e.hh": "/* © 2018 Sign\n * Permission */\n#define A 1\n/* Code */",
    "f.c": "/* SPDX-FileCopyrightText: 2019 Reuse */",
    "g.c.template": "/*** /* Copyright 2020 Template */",
    "h.xml": "<?xml?>\n<!-- Copyright 2021 Interface -->\n<node/>",
    "i/COPYING": "Copyright 2022 Part\r\n",
  });
  expect(await readNotices(directory)).toEqual({
    texts: ["Copyright 2022 Part\n"],
    comments: [
      lines,
      "// Copyright 2016 Windows\n// Its license",
      "; (c) 2017 Assembler",
      "/* © 2018 Sign\n * Permission */",
      "/* SPDX-FileCopyrightText: 2019 Reuse */",
      "/*** /* Copyright 2020 Template */",
      "<!-- Copyright 2021 Interface -->",
    ],
  });
});

test("writes each notice once", async () => {
  const source = await temporaryDirectory();
  await writeFiles(source, {
    "src/part/LICENSE": "Copyright 2005 Five",
    "src/a.c": "/* Copyright 2001 One */\nint a;\n/* Copyright 2002 Two */",
    "src/deep/b.h": "/*\n * Copyright 2001 One\n */",
    "lib/c.cc": "// Copyright 2003 Three\n",
    "other/d.c": "/* Copyright 2004 Four */",
  });
  await writeNotices(["lib", "src"], false, source);
  const notices = await Bun.file(join(source, "NOTICES.txt")).text();
  expect(notices.match(/Copyright \d+ \w+/g)).toEqual([
    "Copyright 2005 Five",
    "Copyright 2003 Three",
    "Copyright 2001 One",
    "Copyright 2002 Two",
  ]);
  expect(notices).not.toContain("UNICODE LICENSE");

  await writeNotices(["lib"], true, source);
  expect(await Bun.file(join(source, "NOTICES.txt")).text()).toContain("UNICODE LICENSE V3");
});

test("stops if the code of a package names no owner", async () => {
  const source = await temporaryDirectory();
  await writeFiles(source, { "src/a.c": "int a;" });
  await expect(writeNotices(["src"], true, source)).rejects.toThrow("no copyright in src");
});
