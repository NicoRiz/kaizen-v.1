"""Build a signed test-only asset package. Keys stay in memory."""
import base64
import gzip
import json
from pathlib import Path
import subprocess
import sys

folder, revision, origin, store = sys.argv[1:]
root = Path(folder)
files = {str(path.relative_to(root)): base64.b64encode(path.read_bytes()).decode()
         for path in sorted(root.rglob("*")) if path.is_file()}
data = json.dumps(dict(revision=int(revision), origin=origin, files=files)).encode()
payload = gzip.compress(data, mtime=0)
if len(data) > 3000000 or len(payload) > 590000:
    raise ValueError("Update exceeds WebView limits")
key = subprocess.check_output(["openssl", "pkcs12", "-in", store, "-passin",
                               "env:SIGNING_PASSWORD", "-nocerts", "-nodes"])
import tempfile
with tempfile.TemporaryFile() as stream:
    stream.write(payload)
    stream.seek(0)
    fd = stream.fileno()
    signature = subprocess.check_output(["openssl", "dgst", "-sha256", "-sign", "/dev/stdin",
                                         f"/dev/fd/{fd}"], input=key, pass_fds=(fd,))
print(base64.b64encode(signature).decode() + "." + base64.b64encode(payload).decode())
