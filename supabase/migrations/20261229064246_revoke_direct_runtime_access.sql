-- Apply after all application instances use the scoped functions.
REVOKE ALL ON FUNCTION "public"."cleanup_expired_invites"() FROM "service_role";

REVOKE ALL ON TABLE "public"."passkey_credentials" FROM "service_role";

REVOKE ALL ON TABLE "public"."user_data" FROM "service_role";

REVOKE ALL ON TABLE "public"."vault_invites" FROM "service_role";

REVOKE ALL ON TABLE "public"."vault_memberships" FROM "service_role";

REVOKE ALL ON TABLE "public"."vault_ops" FROM "service_role";

REVOKE ALL ON TABLE "public"."vault_snapshot_history" FROM "service_role";

REVOKE ALL ON TABLE "public"."vault_snapshots" FROM "service_role";

REVOKE ALL ON TABLE "public"."vaults" FROM "service_role";
