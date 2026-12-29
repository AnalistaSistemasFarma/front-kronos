"""Packs the finished build for a Windows server: no cache, and names that Windows accepts.

Usage: python3 make-package.py <repository folder> <output zip>

Turbopack writes some files with "node:" in the name. Windows rejects ":", so those names and every
reference to them change to "node_". The zip is then read again to prove that no old name is left.
"""
import os
import re
import sys
import zipfile

# Longest folder, below the drive, that the server may put before a file of the package.
FOLDER_LENGTH = 90
MAX_PATH = 260
SKIP = {"cache", "trace", "types", "diagnostics"}
RESERVED = {"con", "prn", "aux", "nul"} | {f"{d}{i}" for d in ("com", "lpt") for i in range(1, 10)}
STEM = re.compile(r"node:\w+_[0-9a-f]{8}")
EXTERNAL = re.compile(rb"[\w./\-\[\]]*\[externals\]_node_\w+_[0-9a-f]{8}\._\.js(?:\.map)?")


def list_files(root):
    found = []
    for top in (".next", "mcp/dist"):
        base = os.path.join(root, top)
        if not os.path.isdir(base):
            sys.exit(f"missing folder: {top}")
        for folder, folders, names in os.walk(base):
            if folder == base and top == ".next":
                folders[:] = [x for x in folders if x not in SKIP]
                names = [x for x in names if x not in SKIP]
            for name in names:
                full = os.path.join(folder, name)
                if os.path.islink(full):
                    sys.exit(f"symbolic link in the build: {os.path.relpath(full, root)}")
                found.append(os.path.relpath(full, root))
    return sorted(found)


def check_windows_name(name, seen):
    if re.search(r'[:*?"<>|\\]', name):
        sys.exit(f"name not valid on Windows: {name}")
    for part in name.split("/"):
        if part.split(".")[0].lower() in RESERVED:
            sys.exit(f"reserved Windows name: {name}")
        if part[-1] in ". ":
            sys.exit(f"name ends with a dot or a space: {name}")
    if name.lower() in seen:
        sys.exit(f"names differ only in case: {name} and {seen[name.lower()]}")
    if FOLDER_LENGTH + 1 + len(name) >= MAX_PATH:
        sys.exit(f"path too long for Windows: {name}")
    seen[name.lower()] = name


def main(root, out):
    files = list_files(root)
    stems = sorted({m for f in files for m in STEM.findall(os.path.basename(f))})
    pairs = [(old.encode(), s.replace(":", "_").encode()) for s in stems for old in (s, s.replace(":", "%3A"))]

    def fix(data):
        count = 0
        for old, new in pairs:
            count += data.count(old)
            data = data.replace(old, new)
        return data, count

    renamed = references = 0
    seen = {}
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as z:
        for f in files:
            with open(os.path.join(root, f), "rb") as handle:
                data, count = fix(handle.read())
            name = fix(f.encode())[0].decode()
            references += count
            renamed += name != f
            check_windows_name(name, seen)
            z.writestr(zipfile.ZipInfo(name, (2026, 1, 1, 0, 0, 0)), data, zipfile.ZIP_DEFLATED)

    forms = [x.encode() for s in stems for x in (s, s.replace(":", "%3A"), s.replace(":", "%3a"), s.replace(":", "\\u003a"))]
    with zipfile.ZipFile(out) as z:
        names = set(z.namelist())
        left, missing = [], set()
        for item in sorted(names):
            data = z.read(item)
            if any(form in item.encode() or form in data for form in forms):
                left.append(item)
            if not item.endswith((".js", ".nft.json")):
                continue
            for match in EXTERNAL.findall(data):
                target = match.decode()
                base = ".next" if target.startswith("server/") else os.path.dirname(item)
                if os.path.normpath(os.path.join(base, target)) not in names:
                    missing.add((item, target))
    if left:
        sys.exit(f"old names remain in {left[:5]}")
    if missing:
        sys.exit(f"references without a file: {sorted(missing)[:5]}")
    longest = max(map(len, names))
    print(f"files {len(files)} renamed {renamed} references {references} longest name {longest} MB {os.path.getsize(out) >> 20}")


if __name__ == "__main__":
    main(*sys.argv[1:3])
