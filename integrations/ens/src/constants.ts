// ENS protocol values Perch uses: text record keys, resolver roles, the agent context text.

/** ENSIP-26 text record keys. */
export const ENDPOINT_KEY = "agent-endpoint[a2a]";
export const CONTEXT_KEY = "agent-context";

/** PermissionedResolverLib / EnhancedAccessControl roles (contracts-v2 @ 07e55a05). */
export const ROLE = {
  SET_ADDRESS: 1n << 0n,
  SET_TEXT: 1n << 4n,
  SET_CONTENTHASH: 1n << 8n,
  SET_ABI: 1n << 12n,
  SET_INTERFACE: 1n << 16n,
  SET_NAME: 1n << 20n,
  SET_DATA: 1n << 24n,
  LINK: 1n << 28n,
  UPGRADE: 1n << 124n,
} as const;

/** The admin bit of a role: lets its holder grant and revoke that role. */
export const adminOf = (role: bigint) => role << 128n;

/** RegistryRolesLib: required to change a name's resolver in the ETHRegistry. */
export const ROLE_SET_RESOLVER = 1n << 24n;

/** Everything the owner gets on the dedicated resolver: every setter role, its admin, and upgrade. */
export const OWNER_ROLES = Object.values(ROLE).reduce((all, role) => all | role | adminOf(role), 0n);
/** perch-admin may set text records and grant or revoke that right. */
export const ADMIN_ROLES = ROLE.SET_TEXT | adminOf(ROLE.SET_TEXT);

/** The resolver's CREATE2 salt input. Fixed, so the resolver address is known before deployment. */
export const resolverSaltInput = (name: string) => `${name}:resolver:v1`;

export const AGENT_CONTEXT_TEXT =
  "Perch: a Telegram agent that places Uniswap v3 limit orders (range orders) on Sepolia and closes them when they fill. " +
  "The worker currently managing orders is at agent-endpoint[a2a]; if it goes down, this record moves to its replacement.";
