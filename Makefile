# Guapo: one entry point for every routine task. `make` lists them.
# Nothing here talks to your hosted Supabase project; deploy steps are in the
# README, run by hand, on purpose.

SHELL := /bin/bash
.DEFAULT_GOAL := help

IOS := ios
PROJECT := $(IOS)/Guapo.xcodeproj
SCHEME := Guapo
FUNCTIONS := supabase/functions
DERIVED_DATA ?= build/DerivedData
DESTINATION ?= $(shell scripts/simulator-destination.sh)
XCODEBUILD := xcodebuild -project $(PROJECT) -scheme $(SCHEME) -derivedDataPath $(DERIVED_DATA)

.PHONY: help
help: ## List the tasks
	@awk 'BEGIN {FS = ":.*## "} /^[a-z0-9-]+:.*## / {printf "  \033[1m%-16s\033[0m %s\n", $$1, $$2}' $(MAKEFILE_LIST)

# --- Setup --------------------------------------------------------------------

.PHONY: bootstrap
bootstrap: ## Install the dev tools (Homebrew), then generate the project
	brew bundle --file Brewfile
	$(MAKE) project

.PHONY: secrets
secrets: ## Create ios/Config/Secrets.xcconfig from the example, if missing
	@test -f $(IOS)/Config/Secrets.xcconfig \
		&& echo "Secrets.xcconfig already exists" \
		|| (cp $(IOS)/Config/Secrets.example.xcconfig $(IOS)/Config/Secrets.xcconfig \
			&& echo "Created ios/Config/Secrets.xcconfig: fill it in (it is git-ignored)")

.PHONY: project
project: ## Generate Guapo.xcodeproj from ios/project.yml
	cd $(IOS) && xcodegen --quiet

.PHONY: open
open: project ## Generate the project and open it in Xcode
	open $(PROJECT)

# --- Build and test -----------------------------------------------------------

.PHONY: build
build: project ## Build the app for the Simulator
	$(XCODEBUILD) -destination '$(DESTINATION)' build -quiet

.PHONY: test
test: test-core test-ios test-functions ## Every test that needs no running services

.PHONY: test-ios
test-ios: project ## App tests, in the Simulator
	$(XCODEBUILD) -destination '$(DESTINATION)' test -quiet

.PHONY: test-core
test-core: ## GuapoCore tests on the Mac (seconds, no Simulator)
	cd $(IOS)/Packages/GuapoCore && swift test --quiet

.PHONY: test-functions
test-functions: ## Edge Function format, lint, type check and tests
	cd $(FUNCTIONS) && deno task ci

# The app encodes the requests, the functions answer them, the app reads the
# answers: three steps, in that order, after an intended wire change.
.PHONY: contract
contract: ## Re-record the app <-> function wire goldens, then check both sides
	cd $(IOS)/Packages/GuapoCore && GUAPO_RECORD_CONTRACT=1 swift test --quiet --filter WireContract
	cd $(FUNCTIONS) && GUAPO_RECORD_CONTRACT=1 deno test --allow-read=.. --allow-env \
		--allow-write=_shared/testing/contract _shared/contract_test.ts
	cd $(IOS)/Packages/GuapoCore && swift test --quiet --filter WireContract

.PHONY: test-db
test-db: ## Row Level Security tests (pgTAP); needs `make db-start`
	supabase test db

# --- Code style ---------------------------------------------------------------

.PHONY: lint
lint: ## Check Swift and TypeScript style without changing anything
	swiftformat --lint .
	swiftlint lint --strict --quiet
	cd $(FUNCTIONS) && deno fmt --check && deno lint

.PHONY: format
format: ## Fix what the formatters can
	swiftformat .
	swiftlint lint --fix --quiet
	cd $(FUNCTIONS) && deno fmt

# --- Local Supabase (Docker) --------------------------------------------------

.PHONY: db-start
db-start: ## Start the local stack (Postgres, Auth, Storage, Functions)
	supabase start

.PHONY: db-stop
db-stop: ## Stop the local stack and free its memory
	supabase stop

.PHONY: db-reset
db-reset: ## Rebuild the local database from the migrations
	supabase db reset

.PHONY: functions-serve
functions-serve: ## Serve Edge Functions locally (reads supabase/functions/.env)
	supabase functions serve --env-file $(FUNCTIONS)/.env

.PHONY: smoke
smoke: ## Tag one photo with real Gemini: make smoke IMAGE=/path/to/photo.jpg
	@test -n "$(IMAGE)" || { echo "usage: make smoke IMAGE=/path/to/photo.jpg"; exit 64; }
	@test -f $(FUNCTIONS)/.env || { echo "Copy $(FUNCTIONS)/.env.example to .env and add GEMINI_API_KEY"; exit 1; }
	cd $(FUNCTIONS) && deno task smoke "$(abspath $(IMAGE))"

.PHONY: smoke-style
smoke-style: ## Real looks for the sample closet; INSPO=/path/to/photo.jpg matches a photo instead
	@test -f $(FUNCTIONS)/.env || { echo "Copy $(FUNCTIONS)/.env.example to .env and add GEMINI_API_KEY"; exit 1; }
	cd $(FUNCTIONS) && deno task smoke:style $(if $(INSPO),--inspo "$(abspath $(INSPO))")

.PHONY: smoke-fit-check
smoke-fit-check: ## One real mirror check: make smoke-fit-check PHOTO=/path/to/mirror.jpg
	@test -n "$(PHOTO)" || { echo "usage: make smoke-fit-check PHOTO=/path/to/mirror.jpg"; exit 64; }
	@test -f $(FUNCTIONS)/.env || { echo "Copy $(FUNCTIONS)/.env.example to .env and add GEMINI_API_KEY"; exit 1; }
	cd $(FUNCTIONS) && deno task smoke:fit-check "$(abspath $(PHOTO))"

# --- Assets -------------------------------------------------------------------

.PHONY: icon
icon: ## Re-render the app icon from the bundled font
	swift scripts/make-app-icon.swift \
		$(IOS)/Guapo/Resources/Fonts/InstrumentSerif-Italic.ttf \
		$(IOS)/Guapo/Resources/Assets.xcassets/AppIcon.appiconset/AppIcon.png

.PHONY: clean
clean: ## Remove build output
	rm -rf build $(IOS)/Packages/GuapoCore/.build
