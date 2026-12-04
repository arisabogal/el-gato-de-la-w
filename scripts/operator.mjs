import { randomBytes, createHash } from "node:crypto";
const [actor, tenant, role = "owner"] = process.argv.slice(2);
if (
  !actor ||
  !/^[a-z0-9_-]{1,64}$/.test(tenant || "") ||
  !["owner", "moderator", "viewer"].includes(role)
) {
  console.error(
    "Usage: node scripts/operator.mjs <operator-name> <workspace-id> [owner|moderator|viewer]",
  );
  process.exit(1);
}
// This is a one-time provisioning command. Run in a private terminal.
const key = randomBytes(32).toString("base64url");
console.log("One-time operator key (deliver privately)\n" + key);
console.log(
  "OPERATORS entry\n" +
    JSON.stringify({
      name: actor,
      keyHash: createHash("sha256").update(key).digest("hex"),
      channels: { [tenant]: role },
    }),
);
