import copy
import http.client
import json
import os
import pathlib
import socket
import subprocess
import time
import urllib.request

os.umask(0o077)
BACKUP = pathlib.Path('/data/backup/group-cache-20261113')
BACKUP.mkdir(exist_ok=True)
VERSION = 'group-cache-20261113'

class Connection(http.client.HTTPConnection):
    def connect(self):
        self.sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        self.sock.connect('/var/run/docker.sock')

def docker(method, path, body=None):
    conn = Connection('localhost', timeout=120)
    conn.request(method, '/v1.41' + path, json.dumps(body) if body is not None else None, {'Content-Type': 'application/json'})
    response = conn.getresponse()
    raw = response.read()
    if response.status >= 300:
        raise RuntimeError(f'Docker HTTP {response.status} at {path}')
    return json.loads(raw) if raw else None

def clone(source, name, port):
    config = copy.deepcopy(source['Config'])
    config['Image'] = 'newapi:' + VERSION
    config['Hostname'] = ''
    host = copy.deepcopy(source['HostConfig'])
    host['PortBindings']['3000/tcp'] = [{'HostIp': '127.0.0.1', 'HostPort': str(port)}]
    config['HostConfig'] = host
    config['NetworkingConfig'] = {'EndpointsConfig': {network: {} for network in source['NetworkSettings']['Networks']}}
    docker('POST', '/containers/create?name=' + name, config)
    docker('POST', '/containers/' + name + '/start')

def verify(base):
    for _ in range(60):
        try:
            with urllib.request.urlopen(base + '/api/status', timeout=10) as response:
                data = json.load(response)
            if data['data']['version'] == VERSION:
                break
        except (OSError, ValueError, KeyError):
            pass
        time.sleep(1)
    else:
        raise RuntimeError('Version failed: ' + base)
    with urllib.request.urlopen(base + '/api/perf-metrics/cache-hit-rates', timeout=120) as response:
        rates = json.load(response)
    assert rates['success'], rates.get('message')
    print('VERIFIED', base, VERSION, 'groups', len(rates['data']['groups']), flush=True)

production = docker('GET', '/containers/new-paid-no-ads-coupons/json')
testing = docker('GET', '/containers/new-api-test/json')
for name, value in [('production', production), ('testing', testing)]:
    (BACKUP / (name + '-inspect.json')).write_text(json.dumps(value))
clone(production, 'new-paid-group-cache', 3023)
verify('http://127.0.0.1:3023')
docker('POST', '/containers/new-api-test/stop?t=30')
docker('POST', '/containers/new-api-test/rename?name=new-api-test-noads-rollback-20261113')
clone(testing, 'new-api-test', 3013)
verify('http://127.0.0.1:3013')

sites = pathlib.Path('/data/migrate/config/etc/nginx/sites-available')
originals = {}
for domain in ['api.krisphyn.cc', 'direct-api.krisphyn.cc']:
    file = sites / domain
    original = file.read_text()
    assert 'proxy_pass http://127.0.0.1:3022;' in original
    (BACKUP / (domain + '.conf')).write_text(original)
    originals[file] = original
    file.write_text(original.replace('proxy_pass http://127.0.0.1:3022;', 'proxy_pass http://127.0.0.1:3023;'))
try:
    subprocess.run(['docker', 'exec', 'nginx', 'nginx', '-t'], check=True)
    subprocess.run(['docker', 'exec', 'nginx', 'nginx', '-s', 'reload'], check=True)
    for domain in ['api.krisphyn.cc', 'direct-api.krisphyn.cc', 'test.krisphyn.cc']:
        raw = subprocess.check_output(['curl', '-fsS', '--max-time', '20', 'https://' + domain + '/api/status'])
        assert json.loads(raw)['data']['version'] == VERSION
except Exception:
    for file, original in originals.items():
        file.write_text(original)
    subprocess.run(['docker', 'exec', 'nginx', 'nginx', '-t'], check=True)
    subprocess.run(['docker', 'exec', 'nginx', 'nginx', '-s', 'reload'], check=True)
    raise
docker('POST', '/containers/new-paid-no-ads-coupons/stop?t=30')
print('CUTOVER_OK', flush=True)
