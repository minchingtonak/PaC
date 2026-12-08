# Pangolin-as-code (PaC)

Runs [Pangolin](https://github.com/fosrl/pangolin) on a Hetzner Cloud VPS, GitOps-style.

- **Pulumi** provisions the infrastructure: the VPS, its firewall and the Porkbun DNS records. It
  also starts [doco-cd](https://github.com/kimdre/doco-cd) once on a fresh server.
- **doco-cd** runs on the VPS and pulls this repository. Every new commit on the tracked branch is
  applied with Docker Compose, the same pull model as Flux, with no Kubernetes.

```text
git push ──▶ GitHub ◀── polled every 60s ── doco-cd (on the VPS) ──▶ docker compose up
                │                                 │
                └── CI: pulumi preview / up       └── deploys stacks/pangolin and stacks/doco-cd
                    (server, firewall, DNS)           (doco-cd updates itself)
```

## Layout

```text
pac/
├── .doco-cd.yml            # what doco-cd deploys from this repo
├── .sops.yaml              # age keys that can decrypt the stack secrets
├── stacks/
│   ├── doco-cd/            # doco-cd itself: image, repo and branch it tracks
│   └── pangolin/           # Pangolin + Gerbil + Traefik, secrets.sops.env
├── pulumi/
│   ├── main.ts             # Pulumi entry point
│   └── infra/              # server, DNS and doco-cd bootstrap components
├── sdks/                   # generated Pulumi SDK for the Porkbun provider
└── Pulumi.<stack>.yaml     # per-stack Pulumi config
```

## Day to day

| Change                                    | How it ships                                                         |
| ----------------------------------------- | -------------------------------------------------------------------- |
| anything in `stacks/` (images, config)    | push to the tracked branch, doco-cd rolls it out within a minute      |
| stack secrets                             | `sops edit stacks/pangolin/secrets.sops.env`, commit, push           |
| doco-cd version or settings               | edit `stacks/doco-cd/compose.yaml`, push; it hands over to itself     |
| server, firewall, DNS                     | Pulumi: preview on the PR, `pulumi up` on merge to `main` (CI)       |

Renovate opens PRs for pinned image digests in `stacks/`, and merging one is a deployment. doco-cd
deploys what is in git: to roll back, push a revert. Moving the branch back is treated as stale
and skipped.

Status lives on the server:

```bash
ssh akmin@$(pulumi stack output serverIpv4)
docker logs -f $(docker ps -q --filter label=com.docker.compose.project=doco-cd)
docker inspect pangolin --format '{{index .Config.Labels "cd.doco.deployment.target.sha"}}'
```

## Secrets

The repository is public, so stack secrets are committed only as
[SOPS](https://getsops.io/)-encrypted dotenv files (`stacks/*/secrets.sops.env`). doco-cd decrypts
them at deploy time with the VPS age key, which Pulumi writes to `/opt/doco-cd/sops_age_key.txt`
(root, `0600`) from the stack's `doco-cd#sopsAgeKey` config. The recipients in `.sops.yaml` are that
key and a personal key for local editing.

Pulumi's own secrets (Hetzner token, Porkbun keys, SSH keys, the age key) stay in Pulumi config,
encrypted with the stack passphrase.

`SECRET_DOMAIN` (+ optional `dnsSubdomain`) in Pulumi config and `DOMAIN` in `secrets.sops.env` must
describe the same domain: Pulumi points DNS at the server, and the stack serves that domain.

## Data

Each stack's state lives under `/srv/<stack>/`, in the directory its container uses for data:
Pangolin's sqlite database, Gerbil's WireGuard key, ACME certificates and logs in
`/srv/pangolin/config`, doco-cd's checkout and deployment state in `/srv/doco-cd/data`. Pangolin's
data sits outside the checkout doco-cd deploys from, so a new revision never touches it. Both are on
the host rather than in Docker volumes, so they can be inspected directly. Hetzner's daily server
backups (`backups: true`) cover the whole disk.

## Creating a stack

Each Pulumi stack is its own server; Hetzner names include the stack name, so stacks coexist.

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
