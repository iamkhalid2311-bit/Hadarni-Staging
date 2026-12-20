-- ============================================================================
-- HADARNI — STAGING VERIFICATION 02
-- Functions, Exact Signatures, SECURITY DEFINER Config & EXECUTE Matrix
-- ============================================================================
-- TARGET STAGING PROJECT : cgkykcofefumexvulbjn (hadarni-staging-r312)
-- FORBIDDEN TARGET       : wbyowihgqhxgyhjkuiwk (Production — NEVER execute here)
-- RUN MODE               : Strictly Read-Only (`SELECT` queries only).
-- PREREQUISITE           : Packets 01 through 07 committed successfully.
-- EXPECTED MATRIX (18 functions total in `public`):
--   - Triggers/helpers (`set_updated_at`, `handle_new_instructor_user`,
--     `sync_attendance_course_and_instructor`): exec_public=false, exec_anon=false, exec_authenticated=false.
--   - `authenticated`-only (`is_active_instructor`, `instructor_reset_student_fingerprint`,
--     `enroll_course_students_model_a`, `delete_instructor_student_safe`,
--     `start_session_atomic`, `close_session_atomic`, `instructor_record_manual_attendance`,
--     `instructor_remove_course_enrollment`, `instructor_reactivate_course_enrollment`):
--     exec_public=false, exec_anon=false, exec_authenticated=true, exec_service_role=false
--     (except `is_active_instructor` where service_role was not explicitly revoked in 03/r2_3_3).
--   - `service_role`-only (`platform_set_instructor_status`, `check_and_increment_rate_limit`,
--     `create_attendance_challenge_atomic`, `consume_attendance_challenge`,
--     `record_attendance_attempt_failure`, `finalize_student_attendance_atomic`):
--     exec_public=false, exec_anon=false, exec_authenticated=false, exec_service_role=true.
-- ============================================================================

SELECT
  p.proname AS function_name,
  pg_catalog.pg_get_function_identity_arguments(p.oid) AS arguments,
  p.prosecdef AS security_definer,
  p.proconfig AS config,
  (
    p.proacl IS NULL
    OR EXISTS (
      SELECT 1
      FROM pg_catalog.aclexplode(p.proacl) a
      WHERE a.grantee = 0::oid
        AND a.privilege_type = 'EXECUTE'
    )
  ) AS exec_public,
  pg_catalog.has_function_privilege('anon', p.oid, 'EXECUTE') AS exec_anon,
  pg_catalog.has_function_privilege('authenticated', p.oid, 'EXECUTE') AS exec_authenticated,
  pg_catalog.has_function_privilege('service_role', p.oid, 'EXECUTE') AS exec_service_role,
  p.proacl
FROM pg_catalog.pg_proc p
JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
ORDER BY p.proname, arguments;
