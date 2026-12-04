"""Build a signed release APK using the Android SDK and JDK."""
import argparse
import os
from pathlib import Path
import subprocess
import tempfile
import zipfile

root = Path(__file__).resolve().parent
src = root / "app/src/main"
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--sdk", default=os.getenv("ANDROID_HOME") or os.getenv("ANDROID_SDK_ROOT"), required=not (os.getenv("ANDROID_HOME") or os.getenv("ANDROID_SDK_ROOT")))
parser.add_argument("--keystore", type=Path, required=True)
parser.add_argument("--alias", default="gallery")
parser.add_argument("--output", type=Path, default=root / "build/arca-gallery-2.4.0.apk")
args = parser.parse_args()
sdk = Path(args.sdk)
tools = sdk / "build-tools/36.1.0"
platform = sdk / "platforms/android-36/android.jar"
jdk = Path(os.environ["JAVA_HOME"]) / "bin"
exe = ".exe" if os.name == "nt" else ""
output = args.output.resolve()
output.parent.mkdir(parents=True, exist_ok=True)
if not os.getenv("ARCA_KS_PASS"):
    parser.error("Set ARCA_KS_PASS to the keystore password.")

def run(*command):
    subprocess.run([str(arg) for arg in command], check=True)

with tempfile.TemporaryDirectory(dir=output.parent) as scratch:
    tmp = Path(scratch)
    classes = tmp / "classes"
    classes.mkdir()
    aapt = tools / ("aapt2" + exe)
    generated = tmp / "generated"
    generated.mkdir()
    run(aapt, "compile", "--dir", src / "res", "-o", tmp / "res.zip")
    unsigned = tmp / "unsigned.apk"
    run(aapt, "link", "-I", platform, "--manifest", src / "AndroidManifest.xml",
        "--java", generated, "-A", src / "assets", "-o", unsigned, tmp / "res.zip")
    run(jdk / ("javac" + exe), "--release", "8", "-encoding", "UTF-8", "-classpath", platform,
        "-d", classes, *sorted((src / "java").rglob("*.java")), *sorted(generated.rglob("*.java")))
    run(jdk / ("java" + exe), "-cp", tools / "lib/d8.jar", "com.android.tools.r8.D8",
        "--release", "--min-api", "26", "--lib", platform, "--output", tmp, *sorted(classes.rglob("*.class")))
    with zipfile.ZipFile(unsigned, "a") as apk:
        apk.write(tmp / "classes.dex", "classes.dex", zipfile.ZIP_DEFLATED)
    run(tools / ("zipalign" + exe), "-f", "4", unsigned, tmp / "aligned.apk")
    signer = [jdk / ("java" + exe), "-jar", tools / "lib/apksigner.jar"]
    signed = tmp / "signed.apk"
    run(*signer, "sign", "--ks", args.keystore, "--ks-key-alias", args.alias,
        "--ks-pass", "env:ARCA_KS_PASS", "--key-pass", "env:ARCA_KS_PASS",
        "--v4-signing-enabled", "false", "--out", signed, tmp / "aligned.apk")
    run(*signer, "verify", "--verbose", signed)
    run(tools / ("zipalign" + exe), "-c", "4", signed)
    signed.replace(output)
print(output)
