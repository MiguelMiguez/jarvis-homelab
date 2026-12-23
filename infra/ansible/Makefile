# Convenience wrapper. Run from infra/ansible inside WSL2 with the venv active.
ENV ?= development
INV := inventories/$(ENV)/hosts.yml
PLAYBOOKS := preflight base docker nvidia storage remote-access deploy backup caddy agent gaming site

.PHONY: deps lint syntax preflight check apply

deps:
	pip install -r requirements.txt
	ansible-galaxy collection install -r requirements.yml

lint:
	yamllint .
	ansible-lint

syntax:
	@for p in $(PLAYBOOKS); do \
		ansible-playbook -i $(INV) playbooks/$$p.yml --syntax-check || exit 1; \
	done

preflight:
	ansible-playbook -i $(INV) playbooks/preflight.yml

check:
	@test -n "$(PLAYBOOK)" || (echo "Usage: make check PLAYBOOK=<name> [ENV=homelab]"; exit 1)
	ansible-playbook -i $(INV) playbooks/$(PLAYBOOK).yml --check --diff

apply:
	@test -n "$(PLAYBOOK)" || (echo "Usage: make apply PLAYBOOK=<name> [ENV=homelab]"; exit 1)
	ansible-playbook -i $(INV) playbooks/$(PLAYBOOK).yml
