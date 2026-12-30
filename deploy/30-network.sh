#!/usr/bin/env bash
source "$(dirname "$0")/env.sh"
on "$RUNNER" "bash $APP/deploy/sprite/network-setup.sh"
