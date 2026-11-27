/**
 * Offline open-source license and attribution catalog for CaiShen.
 * Covers CaiShen's GPL-3.0-only license, runtime components, direct Rust crates,
 * and direct npm packages so Licenses and Credits work completely offline.
 */

export interface RuntimeComponentItem {
  readonly name: string;
  readonly license: string;
  readonly spdx: readonly string[];
  readonly url: string;
}

export interface DependencyCreditItem {
  readonly name: string;
  readonly version: string;
  readonly ecosystem: "Rust" | "npm";
  readonly license: string;
  readonly spdx: readonly string[];
  readonly url: string;
}

export const CAISHEN_REPO_URL = "https://github.com/visorcraft/CaiShen";
export const CAISHEN_ISSUES_URL = "https://github.com/visorcraft/CaiShen/issues";

export const FALLBACK_GPL3_LICENSE_TEXT = `                    GNU GENERAL PUBLIC LICENSE
                       Version 3, 29 June 2007

 Copyright (C) 2007 Free Software Foundation, Inc. <https://fsf.org/>
 Everyone is permitted to copy and distribute verbatim copies
 of this license document, but changing it is not allowed.

CaiShen - Encrypted Household Ledger
Copyright (C) 2026 VisorCraft LLC

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU General Public License as published by
the Free Software Foundation, version 3 of the License (GPL-3.0-only).

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
GNU General Public License for more details.

You should have received a copy of the GNU General Public License
along with this program.  If not, see <https://www.gnu.org/licenses/>.`;

export const SPDX_LICENSE_TEXTS: Readonly<Record<string, string>> = {
  "GPL-3.0-only": FALLBACK_GPL3_LICENSE_TEXT,
  MIT: `MIT License

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.`,
  "Apache-2.0": `Apache License
Version 2.0, January 2004
https://www.apache.org/licenses/

TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION

1. Definitions.
"License" shall mean the terms and conditions for use, reproduction, and
distribution as defined by Sections 1 through 9 of this document.

2. Grant of Copyright License.
Subject to the terms and conditions of this License, each Contributor hereby
grants to You a perpetual, worldwide, non-exclusive, no-charge, royalty-free,
irrevocable copyright license to reproduce, prepare Derivative Works of,
publicly display, publicly perform, sublicense, and distribute the Work and
such Derivative Works in Source or Object form.

3. Grant of Patent License.
Subject to the terms and conditions of this License, each Contributor hereby
grants to You a perpetual, worldwide, non-exclusive, no-charge, royalty-free,
irrevocable patent license to make, have made, use, offer to sell, sell,
import, and otherwise transfer the Work.

4. Redistribution.
You may reproduce and distribute copies of the Work or Derivative Works
thereof in any medium, with or without modifications, and in Source or Object
form, provided that You retain all copyright, patent, trademark, and
attribution notices from the Source form of the Work.

7. Disclaimer of Warranty.
Unless required by applicable law or agreed to in writing, Licensor provides
the Work on an "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND,
either express or implied, including, without limitation, any warranties or
conditions of TITLE, NON-INFRINGEMENT, MERCHANTABILITY, or FITNESS FOR A
PARTICULAR PURPOSE.`,
  "BSD-2-Clause": `BSD 2-Clause License

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are met:

1. Redistributions of source code must retain the above copyright notice,
   this list of conditions and the following disclaimer.

2. Redistributions in binary form must reproduce the above copyright notice,
   this list of conditions and the following disclaimer in the documentation
   and/or other materials provided with the distribution.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS"
AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE
ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE
LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR
CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF
SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS
INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN
CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE)
ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE
POSSIBILITY OF SUCH DAMAGE.`,
  "BSD-3-Clause": `BSD 3-Clause License

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are met:

1. Redistributions of source code must retain the above copyright notice,
   this list of conditions and the following disclaimer.

2. Redistributions in binary form must reproduce the above copyright notice,
   this list of conditions and the following disclaimer in the documentation
   and/or other materials provided with the distribution.

3. Neither the name of the copyright holder nor the names of its
   contributors may be used to endorse or promote products derived from
   this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS"
AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE
ARE DISCLAIMED.`,
  ISC: `ISC License

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY
SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER
RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT,
NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE
USE OR PERFORMANCE OF THIS SOFTWARE.`,
  "LGPL-2.1-or-later": `GNU LESSER GENERAL PUBLIC LICENSE
Version 2.1, February 1999

Copyright (C) 1991, 1999 Free Software Foundation, Inc.
51 Franklin Street, Fifth Floor, Boston, MA 02110-1301 USA

This library is free software; you can redistribute it and/or modify it under
the terms of the GNU Lesser General Public License as published by the Free
Software Foundation; either version 2.1 of the License, or (at your option)
any later version.

This library is distributed in the hope that it will be useful, but WITHOUT
ANY WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS
FOR A PARTICULAR PURPOSE. See the GNU Lesser General Public License for more
details: https://www.gnu.org/licenses/old-licenses/lgpl-2.1.html`,
  "CDLA-Permissive-2.0": `Community Data License Agreement - Permissive - Version 2.0

This is the Community Data License Agreement - Permissive, Version 2.0
("Agreement"). Data is provided to You under this Agreement by each of the
Data Providers. Your exercise of any of the rights and permissions granted
below constitutes Your acceptance and agreement to be bound by the terms and
conditions of this Agreement.

You may use, modify, and redistribute the Data freely without warranty.
Full text: https://cdla.dev/permissive-2-0/`,
  "0BSD": `BSD Zero Clause License (0BSD)

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS.`,
};

export const RUNTIME_COMPONENTS: readonly RuntimeComponentItem[] = [
  {
    name: "Rust Standard Library",
    license: "MIT OR Apache-2.0",
    spdx: ["MIT", "Apache-2.0"],
    url: "https://www.rust-lang.org",
  },
  {
    name: "Tauri 2 (Core, WRY, TAO)",
    license: "Apache-2.0 OR MIT",
    spdx: ["Apache-2.0", "MIT"],
    url: "https://v2.tauri.app",
  },
  {
    name: "MongrelDB-Kit (0.67.1)",
    license: "MIT OR Apache-2.0",
    spdx: ["MIT", "Apache-2.0"],
    url: "https://github.com/visorcraft/MongrelDB-Kit",
  },
  {
    name: "OS WebView (WebKitGTK / WebView2 / WKWebView)",
    license: "LGPL-2.1-or-later / BSD-2-Clause",
    spdx: ["LGPL-2.1-or-later", "BSD-2-Clause"],
    url: "https://v2.tauri.app/reference/webview-versions/",
  },
  {
    name: "React & React DOM (19.3.1)",
    license: "MIT",
    spdx: ["MIT"],
    url: "https://react.dev",
  },
  {
    name: "nginx-light (Container TLS proxy for caishen host)",
    license: "BSD-2-Clause",
    spdx: ["BSD-2-Clause"],
    url: "https://nginx.org",
  },
];

export const DEPENDENCY_CREDITS: readonly DependencyCreditItem[] = [
  // Core & Storage Rust Crates
  {
    name: "mongreldb-kit",
    version: "0.67.1",
    ecosystem: "Rust",
    license: "MIT OR Apache-2.0",
    spdx: ["MIT", "Apache-2.0"],
    url: "https://github.com/visorcraft/MongrelDB-Kit",
  },
  {
    name: "serde",
    version: "1.0.229",
    ecosystem: "Rust",
    license: "MIT OR Apache-2.0",
    spdx: ["MIT", "Apache-2.0"],
    url: "https://github.com/serde-rs/serde",
  },
  {
    name: "serde_json",
    version: "1.0.154",
    ecosystem: "Rust",
    license: "MIT OR Apache-2.0",
    spdx: ["MIT", "Apache-2.0"],
    url: "https://github.com/serde-rs/json",
  },
  {
    name: "uuid",
    version: "1.29.3",
    ecosystem: "Rust",
    license: "Apache-2.0 OR MIT",
    spdx: ["Apache-2.0", "MIT"],
    url: "https://github.com/uuid-rs/uuid",
  },
  {
    name: "chrono",
    version: "0.4.45",
    ecosystem: "Rust",
    license: "MIT OR Apache-2.0",
    spdx: ["MIT", "Apache-2.0"],
    url: "https://github.com/chronotope/chrono",
  },
  {
    name: "chrono-tz",
    version: "0.10.4",
    ecosystem: "Rust",
    license: "MIT OR Apache-2.0",
    spdx: ["MIT", "Apache-2.0"],
    url: "https://github.com/chronotope/chrono-tz",
  },
  {
    name: "calamine",
    version: "0.38.0",
    ecosystem: "Rust",
    license: "MIT",
    spdx: ["MIT"],
    url: "https://github.com/tafia/calamine",
  },
  {
    name: "argon2",
    version: "0.6.0",
    ecosystem: "Rust",
    license: "MIT OR Apache-2.0",
    spdx: ["MIT", "Apache-2.0"],
    url: "https://github.com/RustCrypto/password-hashes",
  },
  // Desktop & Mobile Shell Rust Crates
  {
    name: "tauri",
    version: "2.12.7",
    ecosystem: "Rust",
    license: "Apache-2.0 OR MIT",
    spdx: ["Apache-2.0", "MIT"],
    url: "https://github.com/tauri-apps/tauri",
  },
  {
    name: "tauri-build",
    version: "2.7.6",
    ecosystem: "Rust",
    license: "Apache-2.0 OR MIT",
    spdx: ["Apache-2.0", "MIT"],
    url: "https://github.com/tauri-apps/tauri",
  },
  {
    name: "tauri-plugin-opener",
    version: "2.7.3",
    ecosystem: "Rust",
    license: "Apache-2.0 OR MIT",
    spdx: ["Apache-2.0", "MIT"],
    url: "https://github.com/tauri-apps/plugins-workspace",
  },
  {
    name: "wry",
    version: "0.57.4",
    ecosystem: "Rust",
    license: "Apache-2.0 OR MIT",
    spdx: ["Apache-2.0", "MIT"],
    url: "https://github.com/tauri-apps/wry",
  },
  {
    name: "tao",
    version: "0.37.3",
    ecosystem: "Rust",
    license: "Apache-2.0",
    spdx: ["Apache-2.0"],
    url: "https://github.com/tauri-apps/tao",
  },
  {
    name: "rfd",
    version: "0.17.2",
    ecosystem: "Rust",
    license: "MIT",
    spdx: ["MIT"],
    url: "https://github.com/PolyMeilex/rfd",
  },
  {
    name: "arboard",
    version: "3.7.0",
    ecosystem: "Rust",
    license: "MIT OR Apache-2.0",
    spdx: ["MIT", "Apache-2.0"],
    url: "https://github.com/1Password/arboard",
  },
  {
    name: "notify-rust",
    version: "4.19.0",
    ecosystem: "Rust",
    license: "MIT OR Apache-2.0",
    spdx: ["MIT", "Apache-2.0"],
    url: "https://github.com/hoodie/notify-rust",
  },
  {
    name: "jni",
    version: "0.21.1",
    ecosystem: "Rust",
    license: "MIT OR Apache-2.0",
    spdx: ["MIT", "Apache-2.0"],
    url: "https://github.com/jni-rs/jni-rs",
  },
  {
    name: "ndk-context",
    version: "0.1.1",
    ecosystem: "Rust",
    license: "MIT OR Apache-2.0",
    spdx: ["MIT", "Apache-2.0"],
    url: "https://github.com/rust-windowing/android-ndk-rs",
  },
  {
    name: "objc2",
    version: "0.6.5",
    ecosystem: "Rust",
    license: "MIT",
    spdx: ["MIT"],
    url: "https://github.com/madsmtm/objc2",
  },
  // Host Server, Remote HTTPS & Security Rust Crates
  {
    name: "axum",
    version: "0.8.9",
    ecosystem: "Rust",
    license: "MIT",
    spdx: ["MIT"],
    url: "https://github.com/tokio-rs/axum",
  },
  {
    name: "tokio",
    version: "1.54.1",
    ecosystem: "Rust",
    license: "MIT",
    spdx: ["MIT"],
    url: "https://github.com/tokio-rs/tokio",
  },
  {
    name: "reqwest",
    version: "0.12.28",
    ecosystem: "Rust",
    license: "MIT OR Apache-2.0",
    spdx: ["MIT", "Apache-2.0"],
    url: "https://github.com/seanmonstar/reqwest",
  },
  {
    name: "hyper",
    version: "1.13.0",
    ecosystem: "Rust",
    license: "MIT",
    spdx: ["MIT"],
    url: "https://github.com/hyperium/hyper",
  },
  {
    name: "rustls",
    version: "0.23.46",
    ecosystem: "Rust",
    license: "Apache-2.0 OR ISC OR MIT",
    spdx: ["Apache-2.0", "ISC", "MIT"],
    url: "https://github.com/rustls/rustls",
  },
  {
    name: "tokio-rustls",
    version: "0.26.6",
    ecosystem: "Rust",
    license: "MIT OR Apache-2.0",
    spdx: ["MIT", "Apache-2.0"],
    url: "https://github.com/rustls/tokio-rustls",
  },
  {
    name: "ring",
    version: "0.17.14",
    ecosystem: "Rust",
    license: "Apache-2.0 AND ISC",
    spdx: ["Apache-2.0", "ISC"],
    url: "https://github.com/briansmith/ring",
  },
  {
    name: "webpki-roots",
    version: "1.0.12",
    ecosystem: "Rust",
    license: "CDLA-Permissive-2.0",
    spdx: ["CDLA-Permissive-2.0"],
    url: "https://github.com/rustls/webpki-roots",
  },
  {
    name: "url",
    version: "2.5.9",
    ecosystem: "Rust",
    license: "MIT OR Apache-2.0",
    spdx: ["MIT", "Apache-2.0"],
    url: "https://github.com/servo/rust-url",
  },
  {
    name: "zeroize",
    version: "1.9.2",
    ecosystem: "Rust",
    license: "Apache-2.0 OR MIT",
    spdx: ["Apache-2.0", "MIT"],
    url: "https://github.com/RustCrypto/utils",
  },
  {
    name: "subtle",
    version: "2.6.1",
    ecosystem: "Rust",
    license: "BSD-3-Clause",
    spdx: ["BSD-3-Clause"],
    url: "https://github.com/dalek-cryptography/subtle",
  },
  {
    name: "tempfile",
    version: "3.27.0",
    ecosystem: "Rust",
    license: "MIT OR Apache-2.0",
    spdx: ["MIT", "Apache-2.0"],
    url: "https://github.com/Stebalien/tempfile",
  },
  {
    name: "rcgen",
    version: "0.13.2",
    ecosystem: "Rust",
    license: "MIT OR Apache-2.0",
    spdx: ["MIT", "Apache-2.0"],
    url: "https://github.com/rustls/rcgen",
  },
  // Direct npm packages (Runtime + Build/Test)
  {
    name: "react",
    version: "19.3.1",
    ecosystem: "npm",
    license: "MIT",
    spdx: ["MIT"],
    url: "https://react.dev",
  },
  {
    name: "react-dom",
    version: "19.3.1",
    ecosystem: "npm",
    license: "MIT",
    spdx: ["MIT"],
    url: "https://react.dev",
  },
  {
    name: "@tauri-apps/api",
    version: "2.12.5",
    ecosystem: "npm",
    license: "Apache-2.0 OR MIT",
    spdx: ["Apache-2.0", "MIT"],
    url: "https://github.com/tauri-apps/tauri",
  },
  {
    name: "@fluent/bundle",
    version: "0.18.0",
    ecosystem: "npm",
    license: "Apache-2.0",
    spdx: ["Apache-2.0"],
    url: "https://projectfluent.org",
  },
  {
    name: "@tanstack/react-virtual",
    version: "3.14.28",
    ecosystem: "npm",
    license: "MIT",
    spdx: ["MIT"],
    url: "https://tanstack.com/virtual",
  },
  {
    name: "vite",
    version: "6.4.6",
    ecosystem: "npm",
    license: "MIT",
    spdx: ["MIT"],
    url: "https://vite.dev",
  },
  {
    name: "@vitejs/plugin-react",
    version: "4.7.0",
    ecosystem: "npm",
    license: "MIT",
    spdx: ["MIT"],
    url: "https://github.com/vitejs/vite-plugin-react",
  },
  {
    name: "typescript",
    version: "5.9.3",
    ecosystem: "npm",
    license: "Apache-2.0",
    spdx: ["Apache-2.0"],
    url: "https://www.typescriptlang.org",
  },
  {
    name: "vitest",
    version: "3.2.7",
    ecosystem: "npm",
    license: "MIT",
    spdx: ["MIT"],
    url: "https://vitest.dev",
  },
  {
    name: "jsdom",
    version: "26.1.0",
    ecosystem: "npm",
    license: "MIT",
    spdx: ["MIT"],
    url: "https://github.com/jsdom/jsdom",
  },
  {
    name: "@testing-library/react",
    version: "16.3.3",
    ecosystem: "npm",
    license: "MIT",
    spdx: ["MIT"],
    url: "https://testing-library.com",
  },
  {
    name: "@testing-library/jest-dom",
    version: "6.9.1",
    ecosystem: "npm",
    license: "MIT",
    spdx: ["MIT"],
    url: "https://github.com/testing-library/jest-dom",
  },
  {
    name: "@testing-library/user-event",
    version: "14.6.13",
    ecosystem: "npm",
    license: "MIT",
    spdx: ["MIT"],
    url: "https://github.com/testing-library/user-event",
  },
];

export function combineSpdxTexts(spdxIds: readonly string[], gplText?: string): string {
  const seen = new Set<string>();
  const sections: string[] = [];
  for (const id of spdxIds) {
    if (seen.has(id)) {
      continue;
    }
    seen.add(id);
    const body =
      id === "GPL-3.0-only" && gplText
        ? gplText
        : (SPDX_LICENSE_TEXTS[id] ?? `License identifier: ${id}`);
    sections.push(`===== ${id} =====\n\n${body}`);
  }
  return sections.join("\n\n");
}

export function buildThirdPartyLicensesText(): string {
  const divider = "================================================================";
  const grouped = new Map<string, DependencyCreditItem[]>();

  for (const dep of DEPENDENCY_CREDITS) {
    for (const spdxId of dep.spdx) {
      const list = grouped.get(spdxId) ?? [];
      list.push(dep);
      grouped.set(spdxId, list);
    }
  }

  const lines: string[] = [
    "CaiShen Third-Party Open-Source Licenses",
    "Direct Rust crates and npm packages bundled with CaiShen.",
    "",
  ];

  const order = ["MIT", "Apache-2.0", "BSD-3-Clause", "BSD-2-Clause", "ISC", "CDLA-Permissive-2.0", "0BSD"];
  for (const spdxId of order) {
    const items = grouped.get(spdxId);
    if (!items || items.length === 0) {
      continue;
    }
    lines.push(divider);
    lines.push(`SPDX: ${spdxId}`);
    lines.push(
      `Applies to (${items.length}): ${items
        .map((i) => `${i.name} ${i.version} [${i.ecosystem}]`)
        .join(", ")}`,
    );
    lines.push(divider);
    lines.push("");
    lines.push(SPDX_LICENSE_TEXTS[spdxId] ?? "");
    lines.push("");
  }

  return lines.join("\n").trim();
}

export function buildAcknowledgmentsText(): string {
  return [
    "CaiShen - Acknowledgments & Open-Source Credits",
    "================================================================",
    "",
    "Copyright (C) 2026 VisorCraft LLC",
    `Project repository: ${CAISHEN_REPO_URL}`,
    "License: GNU General Public License v3.0 only (GPL-3.0-only)",
    "",
    "CaiShen is built on open-source foundations under GPL-3.0-compatible",
    "licenses (MIT, Apache-2.0, BSD-2-Clause, BSD-3-Clause, ISC,",
    "LGPL-2.1-or-later, and CDLA-Permissive-2.0).",
    "",
    "Core Architecture & Storage:",
    "- MongrelDB-Kit (embedded encrypted document and register storage)",
    "- Rust standard library, serde, chrono, argon2, zeroize, subtle",
    "",
    "Desktop, Mobile & Host Stack:",
    "- Tauri 2 (Core, WRY, TAO, opener plugin) & native OS WebViews",
    "- Axum, Tokio, Hyper, Reqwest, Rustls, Ring (TLS & HTTPS host)",
    "- nginx-light container TLS reverse proxy",
    "",
    "User Interface & Localization:",
    "- React 19 & React DOM",
    "- Mozilla Project Fluent (@fluent/bundle) for English and Thai i18n",
    "- TanStack Virtual (@tanstack/react-virtual) for high-volume ledgers",
    "- Vite, TypeScript, Vitest, and Testing Library",
    "",
    "If you spot a missing license notice or attribution gap, please report it at:",
    CAISHEN_ISSUES_URL,
  ].join("\n");
}

export function buildRuntimeLicensesText(): string {
  const divider = "================================================================";
  const blocks: string[] = [
    "CaiShen Runtime Component Licenses",
    "System and platform libraries CaiShen relies on at execution.",
    "",
  ];

  const bySpdx = new Map<string, string[]>();
  for (const comp of RUNTIME_COMPONENTS) {
    for (const id of comp.spdx) {
      const list = bySpdx.get(id) ?? [];
      list.push(comp.name);
      bySpdx.set(id, list);
    }
  }

  for (const [spdxId, names] of bySpdx.entries()) {
    blocks.push(divider);
    blocks.push(`SPDX: ${spdxId}`);
    blocks.push(`Applies to: ${names.join(", ")}`);
    blocks.push(divider);
    blocks.push("");
    blocks.push(SPDX_LICENSE_TEXTS[spdxId] ?? "");
    blocks.push("");
  }

  return blocks.join("\n").trim();
}
