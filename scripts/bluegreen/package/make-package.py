"""Packs the finished build for a Windows server: no cache, and names that Windows accepts.

Usage: python3 make-package.py <repository folder> <output zip> [<source maps zip>]

Turbopack writes some files with "node:" in the name. Windows rejects ":", so those names and every
reference to them change to "node_". Every file of the build is checked, to prove that no old name is
left and that every reference has its file. Only after that check, the files that the server does not
use while it runs stay out of the package: source maps and build traces.
"""
import os
import re
import sys
import zipfile

# Longest folder, below the drive, that the server may put before a file of the package.
FOLDER_LENGTH = 90
MAX_PATH = 260
SKIP = {"cache", "trace", "types", "diagnostics"}
# Not used by "next start". The source maps go to their own zip.
NOT_SHIPPED = (".map", ".nft.json")
RESERVED = {"con", "prn", "aux", "nul"} | {f"{d}{i}" for d in ("com", "lpt") for i in range(1, 10)}
STEM = re.compile(r"node:\w+_[0-9a-f]{8}")
EXTERNAL = re.compile(rb"[\w./\-\[\]]*\[externals\]_node_\w+_[0-9a-f]{8}\._\.js(?:\.map)?")
# Fixed texts that are part of every match of the slow searches.
EXTERNAL_TEXT = b"[externals]_node_"
PATH_BYTES = bytes(c for c in range(128) if re.match(rb"[\w./\-\[\]]", bytes([c])))
OLD_SEPARATORS = (":", "%3A", "%3a", "\\u003a")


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


def find_externals(data):
    """Same result as EXTERNAL.findall(data), without a try at every byte of the file.

    A match always has EXTERNAL_TEXT, so the search goes from one to the next. The text before it
    that may be part of the path starts after the last byte that a path cannot have.
    """
    found, end = [], 0
    while (at := data.find(EXTERNAL_TEXT, end)) >= 0:
        before = data[end:at]
        match = EXTERNAL.match(data, end + len(before.rstrip(PATH_BYTES)))
        if match:
            found.append(match.group())
            end = match.end()
        else:
            # The pattern has already tried every EXTERNAL_TEXT of this run of path bytes.
            end = at + len(EXTERNAL_TEXT)
    return found


def make_old_forms(stems):
    return [s.replace(":", x).encode() for s in stems for x in OLD_SEPARATORS]


def has_old_form(data, forms):
    """Same result as any(form in data for form in forms): each form starts with one of four texts."""
    return any(b"node" + x.encode() in data for x in OLD_SEPARATORS) and any(form in data for form in forms)


def main(root, out, maps_out=None):
    files = list_files(root)
    stems = sorted({m for f in files for m in STEM.findall(os.path.basename(f))})
    pairs = [(old.encode(), s.replace(":", "_").encode()) for s in stems for old in (s, s.replace(":", "%3A"))]
    forms = make_old_forms(stems)

    def fix(data):
        count = 0
        for old, new in pairs:
            found = data.count(old)
            if found:
                count += found
                data = data.replace(old, new)
        return data, count

    # ---- 1. every file gets its Windows name; the check covers the whole build
    renamed = references = 0
    seen, names = {}, {}
    for f in files:
        name = fix(f.encode())[0].decode()
        renamed += name != f
        check_windows_name(name, seen)
        names[name] = f
    left, missing, shipped, maps = [], set(), {}, None
    if maps_out:
        maps = zipfile.ZipFile(maps_out, "w", zipfile.ZIP_DEFLATED, compresslevel=1)
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as z:
        for name, f in names.items():
            with open(os.path.join(root, f), "rb") as handle:
                data, count = fix(handle.read())
            references += count
            if has_old_form(name.encode(), forms) or has_old_form(data, forms):
                left.append(name)
            if name.endswith((".js", ".nft.json")):
                for match in find_externals(data):
                    target = match.decode()
                    base = ".next" if target.startswith("server/") else os.path.dirname(name)
                    if os.path.normpath(os.path.join(base, target)) not in names:
                        missing.add((name, target))
            # ---- 2. only now a file may stay out
            if not name.endswith(NOT_SHIPPED):
                z.writestr(zipfile.ZipInfo(name, (2026, 1, 1, 0, 0, 0)), data, zipfile.ZIP_DEFLATED)
                shipped[name] = len(data)
            elif maps and name.endswith(".map"):
                maps.writestr(zipfile.ZipInfo(name, (2026, 1, 1, 0, 0, 0)), data, zipfile.ZIP_DEFLATED)
    if maps:
        maps.close()
    if left:
        sys.exit(f"old names remain in {left[:5]}")
    if missing:
        sys.exit(f"references without a file: {sorted(missing)[:5]}")

    # ---- 3. the zip is read again: it has the checked files, complete, and nothing else
    with zipfile.ZipFile(out) as z:
        if {i.filename: i.file_size for i in z.infolist()} != shipped or z.testzip():
            sys.exit("the zip is not equal to the checked files")
    longest = max(map(len, names))
    print(f"files {len(shipped)} left out {len(files) - len(shipped)} renamed {renamed} references {references} longest name {longest} MB {os.path.getsize(out) >> 20}")


if __name__ == "__main__":
    main(*sys.argv[1:4])
