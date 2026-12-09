#!/usr/bin/env python3
"""Lance la boutique et conserve une clé de gestion privée sur cet ordinateur."""
import os
from pathlib import Path
import secrets
import subprocess
import sys

root = Path(__file__).resolve().parent
key_path = root / '.admin-key'
if not os.environ.get('CROISS_ADMIN_TOKEN'):
    try:
        if not key_path.exists():
            with key_path.open('x') as file:
                file.write(secrets.token_urlsafe(32))
            key_path.chmod(0o600)
        os.environ['CROISS_ADMIN_TOKEN'] = key_path.read_text().strip()
    except OSError:
        print('Impossible de créer la clé de gestion. Vérifie les permissions du dossier.')
        sys.exit(1)
print('\nClé privée de gestion (ne pas partager avec les clients) :')
print(os.environ['CROISS_ADMIN_TOKEN'])
print('La page de gestion est /admin.html sur la même adresse que la boutique.\n',flush=True)
try:
    subprocess.run([sys.executable, str(root / 'server.py'), *sys.argv[1:]], env=os.environ,check=True)
except KeyboardInterrupt:
    pass
except subprocess.CalledProcessError as e:
    sys.exit(e.returncode)
