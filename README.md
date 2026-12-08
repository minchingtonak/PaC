# Pangolin as Code

Runs [Pangolin](https://github.com/fosrl/pangolin) on a Hetzner Cloud VPS.

- **Pulumi** provisions the VPS, its firewall and the Porkbun DNS records. It
  also starts [doco-cd](https://github.com/kimdre/doco-cd) once on a fresh server.
- **doco-cd** runs on the VPS and pulls this repository. Every new commit on the tracked branch is
  applied with Docker Compose, the same pull model as Flux, with no Kubernetes.

## Secrets

The repository is public, so stack secrets are committed only as
[SOPS](https://getsops.io/)-encrypted dotenv files (`stacks/*/secrets.sops.env`). doco-cd decrypts
them at deploy time with the VPS age key.

Pulumi's own secrets (Hetzner token, Porkbun keys, SSH keys, the age key) stay in Pulumi config,
encrypted with the stack passphrase.

`SECRET_DOMAIN` (+ optional `dnsSubdomain`) in Pulumi config and `DOMAIN` in `secrets.sops.env` must
describe the same domain.

## Creating a stack

Each Pulumi stack is its own server. Hetzner names include the stack name, so stacks coexist.

```bash
export PULUMI_CONFIG_PASSPHRASE=...          # same passphrase as the CI secret

# 1. a dedicated age key for the server; put its public key in .sops.yaml and
#    run `sops updatekeys` on the secrets files
age-keygen -pq -o vps-age-key.txt

# 2. Pulumi config (copy the shared credentials from an existing stack)
pulumi stack init <stack> --copy-config-from <existing-stack>
pulumi config set --secret 'doco-cd#sopsAgeKey' < vps-age-key.txt
pulumi config set dnsSubdomain test          # optional: serve from test.<SECRET_DOMAIN>

# 3. stack secrets (DOMAIN, ACME_EMAIL, SERVER_SECRET)
sops edit stacks/pangolin/secrets.sops.env

# 4. point `reference` in stacks/doco-cd/compose.yaml at the branch to deploy,
#    commit, push, then provision
pulumi up
```

`pulumi up` creates the server, waits for cloud-init, then runs the doco-cd bootstrap
(`pulumi/infra/doco-cd.ts`). The bootstrap deploys every stack in `.doco-cd.yml` once and leaves a
doco-cd container that manages itself from then on.

## Prerequisites

- Pulumi CLI, pnpm, [SOPS](https://getsops.io/) and [age](https://age-encryption.org/)
- Hetzner Cloud project and API token
- Porkbun domain with API access
