import * as fs from 'node:fs';
import * as path from 'node:path';
import * as pulumi from '@pulumi/pulumi';
import * as hcloud from '@pulumi/hcloud';
import * as command from '@pulumi/command';
import { SERVER_USERNAME } from './constants';

/**
 * doco-cd's own compose file. The bootstrap runs the same image against the
 * same repository and reference, so this file is the only place to change
 * them.
 */
const COMPOSE_FILE = path.join(
  __dirname,
  '..',
  '..',
  'stacks',
  'doco-cd',
  'compose.yaml',
);

// Must match the `sops_age_key` secret in the compose file.
const AGE_KEY_DIR = '/opt/doco-cd';
const AGE_KEY_FILE = `${AGE_KEY_DIR}/sops_age_key.txt`;
// Must match the `/data` bind mount in the compose file.
const DATA_DIR = '/srv/doco-cd/data';

export interface DocoCdArgs {
  server: hcloud.Server;
  sshPrivateKey: pulumi.Input<string>;
  /** age identity that decrypts the stacks' *.sops.env files */
  sopsAgeKey: pulumi.Input<string>;
  dependsOn: pulumi.Resource;
}

/**
 * Installs doco-cd's age key on the server and, on a server that does not run
 * doco-cd yet, bootstraps it. From then on doco-cd deploys every stack in
 * /.doco-cd.yml from git, itself included, so Pulumi never deploys containers.
 *
 * The command re-runs when the key, the server or doco-cd's image or
 * repository change; apart from rewriting the key that is a no-op once doco-cd
 * is running.
 */
export class DocoCd extends pulumi.ComponentResource {
  public readonly bootstrap: command.remote.Command;

  constructor(
    name: string,
    args: DocoCdArgs,
    opts?: pulumi.ComponentResourceOptions,
  ) {
    super('custom:infra:DocoCd', name, {}, opts);

    const { image, repoUrl, reference } = readComposeFile();

    const script = `set -euo pipefail

# Written in place rather than replaced, so a running doco-cd sees a rotated key
# through its bind mount.
sudo install -d -m 700 ${AGE_KEY_DIR}
sudo sh -c 'umask 077 && cat > ${AGE_KEY_FILE}'

if [ -n "$(docker ps -aq --filter label=com.docker.compose.project=doco-cd)" ]; then
  echo 'doco-cd is already deployed and updates itself from git'
  exit 0
fi

# Clones the repository, deploys every stack in .doco-cd.yml once and exits,
# leaving a doco-cd container that manages itself.
# https://doco.cd/latest/Advanced/Self-Updating/#bootstrap
sudo install -d -m 755 ${DATA_DIR}
docker run --rm \\
  -v /var/run/docker.sock:/var/run/docker.sock \\
  -v ${DATA_DIR}:/data \\
  -v ${AGE_KEY_FILE}:/run/secrets/sops_age_key:ro \\
  -e SOPS_AGE_KEY_FILE=/run/secrets/sops_age_key \\
  -e SELF_UPDATE_ENABLED=true \\
  -e POLL_CONFIG='- url: ${repoUrl}
  reference: ${reference}' \\
  '${image}' apply-self --bootstrap
`;

    this.bootstrap = new command.remote.Command(
      `${name}-bootstrap`,
      {
        connection: {
          host: args.server.ipv4Address,
          user: SERVER_USERNAME,
          privateKey: args.sshPrivateKey,
        },
        create: script,
        stdin: args.sopsAgeKey,
        addPreviousOutputInEnv: false,
      },
      {
        parent: this,
        dependsOn: args.dependsOn,
        additionalSecretOutputs: ['stdout', 'stderr'],
      },
    );

    this.registerOutputs({ bootstrap: this.bootstrap });
  }
}

function readComposeFile() {
  const compose = fs.readFileSync(COMPOSE_FILE, 'utf8');

  const find = (pattern: RegExp, what: string) => {
    const value = compose.match(pattern)?.[1];
    if (!value) {
      throw new Error(`Could not find ${what} in ${COMPOSE_FILE}`);
    }
    return value;
  };

  return {
    image: find(
      /^\s*image:\s*(ghcr\.io\/kimdre\/doco-cd:\S+)\s*$/m,
      'the doco-cd image',
    ),
    repoUrl: find(/^\s*-\s*url:\s*(\S+)\s*$/m, 'the POLL_CONFIG url'),
    reference: find(/^\s*reference:\s*(\S+)\s*$/m, 'the POLL_CONFIG reference'),
  };
}
