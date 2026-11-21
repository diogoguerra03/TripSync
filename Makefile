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
