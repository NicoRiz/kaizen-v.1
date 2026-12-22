"""Load a dedicated TEST credential in the existing test function, never in the APK."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile


def load(path):
    source = Path(path).resolve()
    if source.is_relative_to(Path(__file__).resolve().parents[1]):
        raise ValueError("Keep configuration files outside the repository")
    return json.loads(source.read_text())


def main():
    if len(sys.argv) != 4:
        raise ValueError("Expected test project ID, Android client JSON and restricted service JSON")
    project, client_path, service_path = sys.argv[1:]
    client = load(client_path)
    service = load(service_path)
    info = client["project_info"]
    if project != info["project_id"] or project != service["project_id"]:
        raise ValueError("Project mismatch")
    if service["type"] != "service_account" or not service["client_email"].startswith("kaizen-fcm-test@"):
        raise ValueError("Use a dedicated kaizen-fcm-test service identity")
    app, = [row for row in client["client"]
            if row["client_info"]["android_client_info"]["package_name"] == "it.kaizen.syncdemo"]
    value = dict(project=project, sender=str(info["project_number"]),
                 app=app["client_info"]["mobilesdk_app_id"], key=app["api_key"][0]["current_key"],
                 email=service["client_email"], pem=service["private_key"])
    # A temporary owner-only dotenv file avoids passing sensitive values in
    # command arguments, terminal history, build logs, or a VITE_* variable.
    with tempfile.TemporaryDirectory() as directory:
        env_file = Path(directory) / "fcm.env"
        env_file.write_text("KAIZEN_FCM_TEST='" + json.dumps(value, separators=(",", ":")) + "'\n")
        os.chmod(env_file, 0o600)
        result = subprocess.run(["supabase", "secrets", "set", "--env-file", str(env_file),
                                 "--project-ref", "botimqgumvrmpvfdtaqj"],
                                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        if result.returncode:
            raise RuntimeError("Secret update failed")
    print("Test configuration stored. No scheduler started.")


if __name__ == "__main__":
    try:
        main()
    except Exception:
        sys.exit("Configuration failed. Check project, restricted test files and Supabase CLI access.")
