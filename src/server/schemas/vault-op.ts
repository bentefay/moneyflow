import { z } from "zod";

/**
 * Base64-encoded encrypted data blob
 */
export const encryptedDataSchema = z
    .string()
    .min(1, "Encrypted data cannot be empty")
    .max(10 * 1024 * 1024, "Encrypted data is too large")
    .refine(
        (val) => {
            try {
                atob(val);
                return true;
            } catch {
                return false;
            }
        },
        { message: "Must be valid base64" }
    );

/**
 * Base64 Loro version vector
 * Binary document version, independent of which peers contributed to an update.
 */
export const versionVectorSchema = z
    .string()
    .min(1, "Version vector required")
    .max(1024 * 1024, "Version vector is too large");

const range = z
    .strictObject({
        peerId: z
            .string()
            .regex(/^(0|[1-9][0-9]{0,19})$/)
            .refine((id) => id.length < 20 || (id.length === 20 && id <= "18446744073709551615")),
        start: z.int32().nonnegative(),
        end: z.int32().positive()
    })
    .refine((value) => value.end > value.start);

// The signed ranges describe this update alone. The full clock belongs to a pull or snapshot.
export const vaultOpInput = z.strictObject({
    id: z.string().uuid(),
    encryptedData: encryptedDataSchema,
    ranges: z
        .array(range)
        .min(1)
        .refine((rows) => new Set(rows.map((row) => row.peerId)).size === rows.length)
});
