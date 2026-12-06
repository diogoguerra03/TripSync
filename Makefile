# TripSync developer entry point. Requires GNU Make and Node.js 20+.
# All logic lives in scripts/dev.mjs so recipes behave the same on Windows, Linux and macOS.

NODE ?= node
DEV  := $(NODE) scripts/dev.mjs
TAG  ?= web

.DEFAULT_GOAL := help
.PHONY: help run run-backend run-frontend test lint build

help:
	@$(DEV) help

run:
	@$(DEV) run

run-backend:
	@$(DEV) run-backend

run-frontend:
	@$(DEV) run-frontend $(TAG)

test:
	@$(DEV) test

lint:
	@$(DEV) lint

build:
	@$(DEV) build

# Local demo data (scripts/seed). Every target needs SEED_DB, SEED_DB_USER and SEED_USER_EMAIL; see README.
.PHONY: seed-check seed-approve seed seed-remove seed-reset
seed-check:
	@$(NODE) scripts/seed/seed.mjs check

seed-approve:
	@$(NODE) scripts/seed/seed.mjs approve

seed:
	@$(NODE) scripts/seed/seed.mjs seed

seed-remove:
	@$(NODE) scripts/seed/seed.mjs remove

seed-reset:
	@$(NODE) scripts/seed/seed.mjs reset
