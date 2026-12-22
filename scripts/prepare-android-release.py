"""Assemble outside the repository. Never connect to Supabase or Firebase."""
import argparse
import json
import os
from pathlib import Path
import re
import runpy
import shutil
import sys

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "supabase/optional/fcm"
PROFILE = json.loads((ROOT / "android/release.json").read_text())
extract = runpy.run_path(str(ROOT / "scripts/firebase-client.py"))["extract"]

def prepare(args):
    target = args.directory.resolve()
    if target.is_relative_to(ROOT) or target.exists():
        raise ValueError()
    if not re.fullmatch(r"[a-z][a-z0-9-]{4,28}[a-z0-9]", args.project):
        raise ValueError()
    if args.project == "kaizen-sync-demo" and not args.lab_retired:
        raise ValueError()
    if (PROFILE["api"] != "https://pflxqxkevdgflcvlebgy.supabase.co" or
            PROFILE["origin"] != "https://kaizen-v1-one.vercel.app" or PROFILE["package"] != "it.kaizen.android"):
        raise ValueError()
    client = extract(args.client, args.project, PROFILE["package"])
    profile = dict(api=PROFILE["api"], origin=PROFILE["origin"], packageName=PROFILE["package"],
                   project=args.project, identity="kaizen-fcm-prod")
    sql = {}
    for file in ("setup.sql", "enable.sql", "pause.sql"):
        text = (SOURCE / file).read_text()
        if file == "setup.sql" and text.count("https://botimqgumvrmpvfdtaqj.supabase.co") != 1:
            raise ValueError()
        text = text.replace("https://botimqgumvrmpvfdtaqj.supabase.co", PROFILE["api"])
        text = text.replace("kaizen-fcm-test-minute", "kaizen-fcm-prod-minute")
        if re.search(r"\b(drop|delete|truncate)\b|botimqgumvrmpvfdtaqj|kaizen-fcm-test", text, re.I):
            raise ValueError()
        sql[file] = text
    os.umask(0o077)
    target.mkdir(mode=0o700)
    fn = target / "supabase/functions/kaizen-fcm"
    fn.mkdir(parents=True)
    for name in ("index.ts", "worker.js"):
        shutil.copyfile(SOURCE / name, fn / name)
    (fn / "profile.js").write_text("export const profile = Object.freeze(" + json.dumps(profile) + ");\n")
    (fn / "client.ts").write_text("export const androidClient: Record<string, string> = " + json.dumps(client) + ";\n")
    for file, text in sql.items():
        (target / file).write_text(text)
    print("Private release prepared. No deployment or activation.")

parser = argparse.ArgumentParser()
parser.add_argument("directory", type=Path)
parser.add_argument("--project", required=True)
parser.add_argument("--client", type=Path, required=True)
parser.add_argument("--lab-retired", action="store_true", help="Attest test sender keys and access are revoked")
try:
    prepare(parser.parse_args())
except Exception:
    sys.exit("Blocked. Check external paths, production package/project, lab retirement and SQL profile.")
