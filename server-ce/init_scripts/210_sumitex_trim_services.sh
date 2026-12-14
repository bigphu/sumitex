#!/bin/bash
# SumiTeX: run fewer processes on a small server. Off unless asked for in
# .env (deploy/README.md, "3. Configure"); runs at every start, before
# runit starts the services. It does nothing twice, and puts things back
# when a setting is taken out (for a container restarted, not recreated).
#
#   SUMITEX_ONE_WEB_PROCESS=true
#     One web process serves both the site and the internal API, instead of
#     two copies of the web app (web on 4000, web-api on 3000). Saves about
#     250 MB. It listens where web-api did (0.0.0.0:3000, so git-bridge
#     still reaches it) and nginx sends the site there.
#
#   SUMITEX_SKIP_SERVICES="linked-url-proxy notifications"
#     Optional services not to start (about 120-150 MB each). Each one
#     takes features with it (deploy/README.md); config/settings.js turns
#     those off. Chat stays: it also keeps review comments.

set -e

service_dir=/etc/service
run="$service_dir/web-overleaf/run"
nginx_site=/etc/nginx/sites-enabled/overleaf.conf

if [ "${SUMITEX_ONE_WEB_PROCESS,,}" = "true" ]; then
  if grep -q '^export ENABLED_SERVICES="web,api"$' "$run"; then
    echo "SumiTeX: one web process (already set up)"
  elif grep -q '^export LISTEN_ADDRESS=127.0.0.1$' "$run" &&
    grep -q '^export ENABLED_SERVICES="web"$' "$run" &&
    grep -q '^export WEB_PORT="4000"$' "$run" &&
    grep -q 'proxy_pass http://127.0.0.1:4000;' "$nginx_site"; then
    sed -i \
      -e 's/^export LISTEN_ADDRESS=127.0.0.1$/export LISTEN_ADDRESS=0.0.0.0/' \
      -e 's/^export ENABLED_SERVICES="web"$/export ENABLED_SERVICES="web,api"/' \
      -e 's/^export WEB_PORT="4000"$/export WEB_PORT="3000"/' \
      "$run"
    sed -i 's|proxy_pass http://127.0.0.1:4000;|proxy_pass http://127.0.0.1:3000;|' "$nginx_site"
    touch "$service_dir/web-api-overleaf/down"
    echo "SumiTeX: one web process (web-api not started)"
  else
    # The image's start scripts aren't the ones this was written for
    echo "SumiTeX: SUMITEX_ONE_WEB_PROCESS ignored: web's start script or nginx's site has changed" >&2
  fi
elif grep -q '^export ENABLED_SERVICES="web,api"$' "$run"; then
  # Set before, not now: back to two processes
  sed -i \
    -e 's/^export LISTEN_ADDRESS=0.0.0.0$/export LISTEN_ADDRESS=127.0.0.1/' \
    -e 's/^export ENABLED_SERVICES="web,api"$/export ENABLED_SERVICES="web"/' \
    -e 's/^export WEB_PORT="3000"$/export WEB_PORT="4000"/' \
    "$run"
  sed -i 's|proxy_pass http://127.0.0.1:3000;|proxy_pass http://127.0.0.1:4000;|' "$nginx_site"
  rm -f "$service_dir/web-api-overleaf/down"
  echo "SumiTeX: two web processes again"
fi

# Only services the editor and the dashboard can do without
skippable="linked-url-proxy notifications"
for name in $skippable; do
  rm -f "$service_dir/$name-overleaf/down"
done
for name in ${SUMITEX_SKIP_SERVICES//,/ }; do
  if [[ " $skippable " != *" $name "* ]]; then
    echo "SumiTeX: SUMITEX_SKIP_SERVICES: '$name' can't be skipped (only: $skippable)" >&2
    continue
  fi
  touch "$service_dir/$name-overleaf/down"
  echo "SumiTeX: $name not started"
done
