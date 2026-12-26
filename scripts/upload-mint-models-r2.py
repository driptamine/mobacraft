"""Upload Mint batch GLBs to R2, excluding duplicate web-models."""

import os
import subprocess
import sys
from pathlib import Path


root = Path(__file__).resolve().parent.parent
config = {}
for line in (root / '.env').read_text().splitlines():
    if '=' not in line or line.lstrip().startswith('#'):
        continue
    key, value = line.split('=', 1)
    config[key.strip()] = value.strip().strip('"\'')

required = ('R2_BUCKET_NAME', 'R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY')
missing = [key for key in required if not config.get(key)]
if missing:
    raise SystemExit(f"Missing R2 settings: {', '.join(missing)}")

env = os.environ.copy()
env['AWS_ACCESS_KEY_ID'] = config['R2_ACCESS_KEY_ID']
env['AWS_SECRET_ACCESS_KEY'] = config['R2_SECRET_ACCESS_KEY']
env['AWS_DEFAULT_REGION'] = 'auto'
env['AWS_EC2_METADATA_DISABLED'] = 'true'

command = [
    'aws', 's3', 'sync', str(root / 'mint-models') + '/',
    f"s3://{config['R2_BUCKET_NAME']}/mint-models/",
    '--endpoint-url', f"https://{config['R2_ACCOUNT_ID']}.r2.cloudflarestorage.com",
    '--exclude', 'web-models/*', '--exclude', '*.DS_Store', '--exclude', '*.blend',
    '--no-progress', *sys.argv[1:],
]
raise SystemExit(subprocess.call(command, env=env))
