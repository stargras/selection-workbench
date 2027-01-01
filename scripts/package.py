"""Package only the reviewed source tree, never databases, logs, or local credentials."""
from hashlib import sha256
from pathlib import Path
import sys
from zipfile import ZipFile, ZIP_DEFLATED

root = Path(__file__).resolve().parents[1]
target = Path(sys.argv[1]).resolve()
if root in target.parents or target.exists() or target.with_suffix(".sha256").exists():
    raise SystemExit("Choose a new output ZIP outside the source directory.")
folders = ["client", "server", "shared", "mcp", "skills", "deploy", "tests", "scripts", "docs", ".github", "launch"]
names = ["package.json", "package-lock.json", "index.html", ".env.example", ".gitignore", ".nvmrc", "Dockerfile", "compose.yaml", ".dockerignore",
         "vite.config.mts", "tailwind.config.ts", "tsconfig.client.json", "tsconfig.server.json",
         "README.md", "AGENTS.md", "CHANGELOG.md", "CONTRIBUTING.md", "SECURITY.md", "THIRD_PARTY.md"]
suffixes = {".ts", ".tsx", ".mjs", ".mts", ".js", ".json", ".md", ".yml", ".css", ".svg", ".csv", ".py", ".command", ".cmd", ".service"}
paths = [root / name for name in names]
for folder in folders:
    for path in (root / folder).rglob("*"):
        if any(part in {"compass-browser", ".runtime", ".local", "node_modules"} for part in path.relative_to(root).parts):
            raise SystemExit("Refusing to package local runtime/profile files.")
        if path.is_symlink():
            raise SystemExit(f"Unexpected symlink: {path.name}")
        if path.is_dir() or path.name == ".DS_Store":
            continue
        if path.name.endswith(".timing.json") or path.suffix not in suffixes or path.stat().st_size > 4000000:
            raise SystemExit(f"Review unexpected file: {path.name}")
        paths.append(path)
with ZipFile(target, "x", ZIP_DEFLATED) as out:
    for path in sorted(paths):
        out.write(path, Path("selection-workbench") / path.relative_to(root))
with ZipFile(target) as archive:
    assert archive.testzip() is None
digest = sha256(target.read_bytes()).hexdigest()
target.with_suffix(".sha256").write_text(f"{digest}  {target.name}\n")
print(f"{len(paths)} files; SHA-256 {digest}")
