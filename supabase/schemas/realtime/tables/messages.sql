CREATE POLICY "MoneyFlow private Realtime receives" ON "realtime"."messages"
  FOR SELECT
  TO "authenticated"
  USING (public.realtime_topic_allowed(realtime.topic(), EXTENSION));

CREATE POLICY "MoneyFlow private Realtime sends" ON "realtime"."messages"
  FOR INSERT
  TO "authenticated"
  WITH CHECK (public.realtime_topic_send_allowed(realtime.topic(), extension));

GRANT SELECT, INSERT ON "realtime"."messages" TO "authenticated";
