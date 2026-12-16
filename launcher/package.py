"""Build EPOCH's self-contained desktop launchers and its editable source archive."""
import os
import shutil
import stat
import subprocess
import tempfile
import zipfile
from pathlib import Path, PurePosixPath

ROOT = Path(__file__).resolve().parent.parent
RELEASE = ROOT / "release"


def check_mac_launchers(archive):
    for entry in archive.namelist():
        script = PurePosixPath(entry)
        if script.name != "Play EPOCH.command":
            continue
        for path in (script, script.parent / "bin/epoch-arm64", script.parent / "bin/epoch-amd64"):
            info = archive.getinfo(str(path))
            if not info.file_size or not (info.external_attr >> 16) & stat.S_IXUSR:
                raise ValueError(f"Missing executable content or permission for {path}")


def write_zip(output, files):
    """Publish complete archives and preserve launcher permissions on macOS."""
    with tempfile.NamedTemporaryFile(dir=output.parent, delete=False) as stage:
        writing = Path(stage.name)
    try:
        with zipfile.ZipFile(writing, "w", compression=zipfile.ZIP_DEFLATED) as archive:
            for path, name, executable in files:
                info = zipfile.ZipInfo.from_file(path, "EPOCH/" + name)
                info.create_system = 3
                info.compress_type = zipfile.ZIP_DEFLATED
                info.external_attr = (stat.S_IFREG | (0o755 if executable else 0o644)) << 16
                with path.open("rb") as source, archive.open(info, "w") as dest:
                    shutil.copyfileobj(source, dest)
            check_mac_launchers(archive)
        writing.chmod(0o644)
        writing.replace(output)
    finally:
        if writing.exists():
            writing.unlink()
    print(f"Created {output.name}", flush=True)


def build():
    go = shutil.which(os.environ.get("GO_BINARY", "go"))
    npm = shutil.which("npm")
    if not go or not npm:
        raise SystemExit("Install Node.js with npm and the Go SDK to build the launchers.")
    go_root = Path(subprocess.check_output([go, "env", "GOROOT"], text=True).strip())
    # npm is a .cmd shim on Windows, which CreateProcess cannot run directly.
    npm_command = (
        ["cmd.exe", "/c", npm] if npm.lower().endswith((".cmd", ".bat")) else [npm]
    )
    subprocess.run(npm_command + ["run", "build"], cwd=ROOT, check=True)
    RELEASE.mkdir(exist_ok=True)

    licenses = [(go_root / "LICENSE", "licenses/Go-LICENSE.txt", False)]
    for name in ("react", "react-dom", "scheduler", "lucide-react", "three"):
        licenses.append((ROOT / "node_modules" / name / "LICENSE", f"licenses/{name}.txt", False))
    for name in ("fonts/DM-Sans-OFL.txt", "fonts/IBM-Plex-Mono-OFL.txt", "assets/worlds/CREDITS.txt"):
        licenses.append((ROOT / "public" / name, "licenses/" + Path(name).name, False))

    with tempfile.TemporaryDirectory(prefix="epoch-launcher-") as tmp:
        stage = Path(tmp)
        shutil.copy2(ROOT / "launcher/main.go", stage / "main.go")
        shutil.copytree(ROOT / "dist", stage / "game")
        mac = [(ROOT / "launcher/Play EPOCH.command", "Play EPOCH.command", True)]
        for platform, arch in (("windows", "amd64"), ("darwin", "arm64"), ("darwin", "amd64")):
            binary = stage / ("EPOCH.exe" if platform == "windows" else f"epoch-{arch}")
            print(f"Building {platform}/{arch}", flush=True)
            env = dict(os.environ, GOOS=platform, GOARCH=arch, CGO_ENABLED="0", GO111MODULE="off", GOTOOLCHAIN="local")
            subprocess.run([go, "build", "-trimpath", "-ldflags=-s -w", "-o", str(binary), "main.go"],
                           cwd=stage, env=env, check=True)
            if platform == "windows":
                write_zip(RELEASE / "EPOCH-Windows.zip", [(binary, "EPOCH.exe", True), *licenses])
            else:
                mac.append((binary, "bin/" + binary.name, True))
        write_zip(RELEASE / "EPOCH-macOS.zip", mac + licenses)

        paths = [ROOT / n for n in (".gitignore", "README.md", "index.html", "package.json",
                                    "package-lock.json", "tsconfig.json", "vite.config.ts",
                                    ".github/workflows/deploy-pages.yml",
                                    "launcher/main.go", "launcher/package.py")]
        for name in ("src", "public"):
            paths.extend(sorted(p for p in (ROOT / name).rglob("*") if p.is_file()))
        source = [(p, p.relative_to(ROOT).as_posix(), False) for p in paths]
        source.extend((path, "launcher/" + name, executable) for path, name, executable in mac + licenses)
        write_zip(ROOT / "EPOCH-source.zip", source)


if __name__ == "__main__":
    build()
