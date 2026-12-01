#!/bin/sh
set -eu
cd /data/group-cache-build-20261113
docker build --cpu-period=100000 --cpu-quota=200000 --network=host -f group-cache.Dockerfile -t newapi:group-cache-20261113 .
