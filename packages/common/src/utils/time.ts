/** Seconds since the epoch plus `seconds`, as a contract `deadline` parameter. */
export const deadlineIn = (seconds: number) => BigInt(Math.floor(Date.now() / 1000) + seconds);
