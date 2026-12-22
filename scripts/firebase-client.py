"""Validate the selected Android attachment. Never print its contents."""
import json
import os
from pathlib import Path
import re
import sys

def extract(path, project="kaizen-sync-demo", package="it.kaizen.syncdemo"):
    root = Path(__file__).resolve().parents[1]
    if path.resolve().is_relative_to(root) or path.stat().st_size > 262144:
        raise ValueError()
    data = json.loads(path.read_text(encoding="utf-8"))
    info = data["project_info"]
    if "private_key" in data or "client_email" in data or info["project_id"] != project:
        raise ValueError()
    client, = [item for item in data["client"]
               if item["client_info"]["android_client_info"]["package_name"] == package]
    sender = str(info["project_number"])
    app = client["client_info"]["mobilesdk_app_id"]
    key = client["api_key"][0]["current_key"]
    if (not re.fullmatch(r"[0-9]{5,20}", sender)
            or not re.fullmatch(f"1:{sender}:android:[a-f0-9]+", app)
            or not re.fullmatch(r"AIza[\w-]{35}", key, re.ASCII)):
        raise ValueError()
    return dict(project=info["project_id"], sender=sender, app=app, key=key)

if __name__ == "__main__":
    try:
        client = extract(Path(sys.argv[1]))
        target = Path(sys.argv[2]).resolve()
        if target.is_relative_to(Path(__file__).resolve().parents[1]):
            raise ValueError()
        with os.fdopen(os.open(target, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600), "w") as out:
            out.write("export const androidClient: Record<string, string> = " + json.dumps(client) + ";\n")
        print("Validated Android client, package and test project")
    except Exception:
        sys.exit("Cannot validate or create private Android client module")
