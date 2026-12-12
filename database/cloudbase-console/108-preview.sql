-- Read-only candidate preview, no identifiers.
SELECT jsonb_build_object('environment_database',current_database(),'baseline_matches',md5(prosrc)='09ed8e0a490149dacd15f9bf82d5b4d5','candidate_already_installed',md5(prosrc)='145f79a28a1f0ab54918e1f07124f642') AS audit FROM pg_proc WHERE oid='public.finalize_experience_without_face_v107(character varying,bigint)'::regprocedure;
