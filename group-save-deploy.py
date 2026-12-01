import pathlib

source = pathlib.Path('/data/group-cache-build-20261113/group-cache-deploy.py').read_text()
source = source.replace("'/data/backup/group-cache-20261113'", "'/data/backup/group-save-hotfix-20261113'")
source = source.replace("VERSION = 'group-cache-20261113'", "VERSION = 'group-save-hotfix-20261113'")
source = source.replace('new-paid-group-cache', 'new-paid-group-save')
source = source.replace('new-paid-no-ads-coupons', 'new-paid-group-cache')
source = source.replace('new-api-test-noads-rollback-20261113', 'new-api-test-group-cache-rollback-20261113')
source = source.replace('3023', '3024').replace('3022', '3023')
exec(compile(source, 'group-save-deploy', 'exec'))
