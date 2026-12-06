import * as pulumi from '@pulumi/pulumi';
import { loadConfiguration, DocoCd, ServerDnsRecords, Server } from './pulumi';

/**
 * Pulumi provisions the VPS, its firewall and DNS records, and starts doco-cd
 * once. Everything that runs on the VPS (Pangolin, Gerbil, Traefik and doco-cd
 * itself) is deployed by doco-cd from stacks/, see /.doco-cd.yml.
 */
function main() {
  const config = loadConfiguration();

  const server = new Server('pangolin-server', {
    // Hetzner names are unique per project, so each stack gets its own.
    name: `pangolin-${pulumi.getStack()}`,
    sshPublicKey: config.sshPublicKeyAkmin,
    vpsDomain: config.domain,
    resourceIdPrefix: 'pangolin',
    backups: true,
  });

  new ServerDnsRecords('pangolin-dns', {
    server: server.server,
    domain: config.dnsZone,
    subdomain: config.dnsSubdomain,
    resourceIdPrefix: 'pangolin',
    porkbunApiKey: config.porkbunApiKey,
    porkbunSecretKey: config.porkbunSecretKey,
  });

  const rebootCommand = server.initializeAndReboot(config.sshPrivateKeyAkmin);

  new DocoCd('doco-cd', {
    server: server.server,
    sshPrivateKey: config.sshPrivateKeyAkmin,
    sopsAgeKey: config.sopsAgeKey,
    dependsOn: rebootCommand,
  });

  return server.server.ipv4Address;
}

export const serverIpv4 = main();
