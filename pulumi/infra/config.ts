import * as pulumi from '@pulumi/pulumi';

interface Config {
  sshPrivateKeyAkmin: pulumi.Output<string>;
  sshPublicKeyAkmin: pulumi.Output<string>;
  porkbunApiKey: pulumi.Output<string>;
  porkbunSecretKey: pulumi.Output<string>;
  /** Porkbun domain the DNS records are created in */
  dnsZone: pulumi.Output<string>;
  /** optional label under the zone, e.g. `test` to serve this stack from test.<zone> */
  dnsSubdomain: string | undefined;
  /** domain Pangolin is served under; must match DOMAIN in stacks/pangolin/secrets.sops.env */
  domain: pulumi.Output<string>;
  /** age identity doco-cd decrypts the stacks' secrets with */
  sopsAgeKey: pulumi.Output<string>;
}

export function loadConfiguration(): Config {
  const config = new pulumi.Config();

  const dnsZone = config.requireSecret('SECRET_DOMAIN');
  const dnsSubdomain = config.get('dnsSubdomain');

  return {
    sshPrivateKeyAkmin: config.requireSecret('akmin#sshPrivateKey'),
    sshPublicKeyAkmin: config.requireSecret('akmin#sshPublicKey'),
    porkbunApiKey: config.requireSecret('porkbun#apiKey'),
    porkbunSecretKey: config.requireSecret('porkbun#secretKey'),
    dnsZone,
    dnsSubdomain,
    domain: dnsSubdomain
      ? pulumi.interpolate`${dnsSubdomain}.${dnsZone}`
      : dnsZone,
    sopsAgeKey: config.requireSecret('doco-cd#sopsAgeKey'),
  };
}
