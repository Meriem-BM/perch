// Small helpers shared by the operator scripts. Scripts print their own output.

export const argv = process.argv.slice(2);

export const hasFlag = (name: string) => argv.includes(`--${name}`);

/** The value after --name, or undefined when the flag is absent. */
export function option(name: string): string | undefined {
  const index = argv.indexOf(`--${name}`);
  return index === -1 ? undefined : argv[index + 1];
}

export function usage(text: string): never {
  console.error(`usage: ${text}`);
  process.exit(2);
}

/** Dry runs are the default: a script signs only with --send. */
export const isSend = () => hasFlag("send");

export function dryRunExit(): never {
  console.log("dry run: nothing signed or sent (add --send)");
  process.exit(0);
}
