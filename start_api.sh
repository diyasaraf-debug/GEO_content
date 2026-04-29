#!/bin/zsh
# Use /usr/bin/python3 (system Python 3.9) which has the project's deps
# installed (dotenv, google-generativeai, requests, etc.) — same interpreter
# the crontab uses. Homebrew python3.14 in $PATH does NOT have these deps,
# so a bare `python3 -m pipeline.api` fails with ModuleNotFoundError: dotenv.
cd "/Users/diyasaraf/Documents/Claude/Projects/FAQ content pipeline"
exec /usr/bin/python3 -m pipeline.api
