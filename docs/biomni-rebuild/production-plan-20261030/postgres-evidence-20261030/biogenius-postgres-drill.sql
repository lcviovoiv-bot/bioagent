--
-- PostgreSQL database dump
--

\restrict ErPrrZ3lgM2rcUUw8pzD6nLoOQljWypM3bnfOXrt8yeGmV8ts1O6ptQJHFv4B8S

-- Dumped from database version 16.15
-- Dumped by pg_dump version 16.15

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: catalog_sku; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.catalog_sku (
    id text NOT NULL,
    name text NOT NULL,
    description text DEFAULT ''::text NOT NULL,
    maturity text DEFAULT 'stub'::text NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.catalog_sku OWNER TO postgres;

--
-- Name: jobs; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.jobs (
    id text NOT NULL,
    user_id text NOT NULL,
    pipeline_id text NOT NULL,
    adapter text DEFAULT 'mock'::text NOT NULL,
    status text DEFAULT 'queued'::text NOT NULL,
    external_id text DEFAULT ''::text NOT NULL,
    cpus integer DEFAULT 1 NOT NULL,
    mem_mb integer DEFAULT 1024 NOT NULL,
    time_sec integer DEFAULT 3600 NOT NULL,
    pipeline_price_fen integer DEFAULT 0 NOT NULL,
    token_estimate_fen integer DEFAULT 0 NOT NULL,
    bill_id text,
    error text DEFAULT ''::text NOT NULL,
    log_tail text DEFAULT ''::text NOT NULL,
    started_at timestamp with time zone,
    ended_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    plan_id text DEFAULT ''::text NOT NULL
);


ALTER TABLE public.jobs OWNER TO postgres;

--
-- Name: plan_confirms; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.plan_confirms (
    user_id text NOT NULL,
    plan_id text NOT NULL,
    job_id text,
    bill_id text,
    status text NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.plan_confirms OWNER TO postgres;

--
-- Name: schema_migrations; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.schema_migrations (
    version text NOT NULL,
    applied_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.schema_migrations OWNER TO postgres;

--
-- Name: sessions; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.sessions (
    id text NOT NULL,
    user_id text NOT NULL,
    token_hash text NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    revoked_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.sessions OWNER TO postgres;

--
-- Name: task_bills; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.task_bills (
    id text NOT NULL,
    user_id text NOT NULL,
    job_id text NOT NULL,
    status text NOT NULL,
    frozen_fen bigint NOT NULL,
    actual_fen bigint,
    note text DEFAULT ''::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    settled_at timestamp with time zone
);


ALTER TABLE public.task_bills OWNER TO postgres;

--
-- Name: user_wallets; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.user_wallets (
    user_id text NOT NULL,
    available bigint DEFAULT 0 NOT NULL,
    frozen bigint DEFAULT 0 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT user_wallets_available_check CHECK ((available >= 0)),
    CONSTRAINT user_wallets_frozen_check CHECK ((frozen >= 0))
);


ALTER TABLE public.user_wallets OWNER TO postgres;

--
-- Name: users; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.users (
    id text NOT NULL,
    phone text NOT NULL,
    password_hash text NOT NULL,
    display_name text DEFAULT ''::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.users OWNER TO postgres;

--
-- Name: wallet_ledger; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.wallet_ledger (
    id text NOT NULL,
    user_id text NOT NULL,
    kind text NOT NULL,
    amount bigint NOT NULL,
    balance_available bigint NOT NULL,
    balance_frozen bigint NOT NULL,
    ref_id text,
    note text DEFAULT ''::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    idempotency_key text DEFAULT ''::text NOT NULL
);


ALTER TABLE public.wallet_ledger OWNER TO postgres;

--
-- Data for Name: catalog_sku; Type: TABLE DATA; Schema: public; Owner: postgres
--

COPY public.catalog_sku (id, name, description, maturity, updated_at) FROM stdin;
\.


--
-- Data for Name: jobs; Type: TABLE DATA; Schema: public; Owner: postgres
--

COPY public.jobs (id, user_id, pipeline_id, adapter, status, external_id, cpus, mem_mb, time_sec, pipeline_price_fen, token_estimate_fen, bill_id, error, log_tail, started_at, ended_at, created_at, updated_at, plan_id) FROM stdin;
j_drill	u_drill	p_drill	mock	queued		2	2048	600	123	45	\N			\N	\N	2026-10-30 03:18:46.912894+00	2026-10-30 03:18:46.912894+00	
\.


--
-- Data for Name: plan_confirms; Type: TABLE DATA; Schema: public; Owner: postgres
--

COPY public.plan_confirms (user_id, plan_id, job_id, bill_id, status, updated_at) FROM stdin;
\.


--
-- Data for Name: schema_migrations; Type: TABLE DATA; Schema: public; Owner: postgres
--

COPY public.schema_migrations (version, applied_at) FROM stdin;
20260922_p0_init	2026-10-30 03:18:38.631988+00
20260922_p1_auth_wallet	2026-10-30 03:18:38.646326+00
20260922_p2_jobs	2026-10-30 03:18:38.741338+00
20260922_p5_plan_confirm	2026-10-30 03:18:38.752252+00
20260922_p6_billing_credit	2026-10-30 03:18:38.762177+00
20260922_p7_demo_align	2026-10-30 03:18:38.76829+00
\.


--
-- Data for Name: sessions; Type: TABLE DATA; Schema: public; Owner: postgres
--

COPY public.sessions (id, user_id, token_hash, expires_at, revoked_at, created_at) FROM stdin;
\.


--
-- Data for Name: task_bills; Type: TABLE DATA; Schema: public; Owner: postgres
--

COPY public.task_bills (id, user_id, job_id, status, frozen_fen, actual_fen, note, created_at, settled_at) FROM stdin;
\.


--
-- Data for Name: user_wallets; Type: TABLE DATA; Schema: public; Owner: postgres
--

COPY public.user_wallets (user_id, available, frozen, updated_at) FROM stdin;
ac9fcbee530905df3de99c7c6c96d43f	20000	0	2026-10-30 03:18:38.646326+00
u_drill	10000	250	2026-10-30 03:18:46.912894+00
\.


--
-- Data for Name: users; Type: TABLE DATA; Schema: public; Owner: postgres
--

COPY public.users (id, phone, password_hash, display_name, created_at) FROM stdin;
ac9fcbee530905df3de99c7c6c96d43f	13800138000	$2a$10$kTOvl28lj5mMIOFpZj2gYe/QvevBfaDdL/rr71ZUw18z0U5pCLAAS	林研	2026-10-30 03:18:38.646326+00
u_drill	13800000000	x	drill	2026-10-30 03:18:46.912894+00
\.


--
-- Data for Name: wallet_ledger; Type: TABLE DATA; Schema: public; Owner: postgres
--

COPY public.wallet_ledger (id, user_id, kind, amount, balance_available, balance_frozen, ref_id, note, created_at, idempotency_key) FROM stdin;
\.


--
-- Name: catalog_sku catalog_sku_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.catalog_sku
    ADD CONSTRAINT catalog_sku_pkey PRIMARY KEY (id);


--
-- Name: jobs jobs_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.jobs
    ADD CONSTRAINT jobs_pkey PRIMARY KEY (id);


--
-- Name: plan_confirms plan_confirms_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.plan_confirms
    ADD CONSTRAINT plan_confirms_pkey PRIMARY KEY (user_id, plan_id);


--
-- Name: schema_migrations schema_migrations_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.schema_migrations
    ADD CONSTRAINT schema_migrations_pkey PRIMARY KEY (version);


--
-- Name: sessions sessions_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.sessions
    ADD CONSTRAINT sessions_pkey PRIMARY KEY (id);


--
-- Name: sessions sessions_token_hash_key; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.sessions
    ADD CONSTRAINT sessions_token_hash_key UNIQUE (token_hash);


--
-- Name: task_bills task_bills_job_id_key; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.task_bills
    ADD CONSTRAINT task_bills_job_id_key UNIQUE (job_id);


--
-- Name: task_bills task_bills_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.task_bills
    ADD CONSTRAINT task_bills_pkey PRIMARY KEY (id);


--
-- Name: user_wallets user_wallets_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.user_wallets
    ADD CONSTRAINT user_wallets_pkey PRIMARY KEY (user_id);


--
-- Name: users users_phone_key; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_phone_key UNIQUE (phone);


--
-- Name: users users_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_pkey PRIMARY KEY (id);


--
-- Name: wallet_ledger wallet_ledger_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.wallet_ledger
    ADD CONSTRAINT wallet_ledger_pkey PRIMARY KEY (id);


--
-- Name: idx_sessions_token_hash; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX idx_sessions_token_hash ON public.sessions USING btree (token_hash);


--
-- Name: idx_sessions_user_id; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX idx_sessions_user_id ON public.sessions USING btree (user_id);


--
-- Name: idx_task_bills_user_id; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX idx_task_bills_user_id ON public.task_bills USING btree (user_id);


--
-- Name: idx_wallet_ledger_user_id; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX idx_wallet_ledger_user_id ON public.wallet_ledger USING btree (user_id);


--
-- Name: jobs_user_plan_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX jobs_user_plan_idx ON public.jobs USING btree (user_id, plan_id);


--
-- Name: jobs_user_status_idx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX jobs_user_status_idx ON public.jobs USING btree (user_id, status);


--
-- Name: wallet_ledger_user_idem_uidx; Type: INDEX; Schema: public; Owner: postgres
--

CREATE UNIQUE INDEX wallet_ledger_user_idem_uidx ON public.wallet_ledger USING btree (user_id, idempotency_key) WHERE (idempotency_key <> ''::text);


--
-- Name: jobs jobs_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.jobs
    ADD CONSTRAINT jobs_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id);


--
-- Name: plan_confirms plan_confirms_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.plan_confirms
    ADD CONSTRAINT plan_confirms_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id);


--
-- Name: sessions sessions_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.sessions
    ADD CONSTRAINT sessions_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id);


--
-- Name: task_bills task_bills_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.task_bills
    ADD CONSTRAINT task_bills_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id);


--
-- Name: user_wallets user_wallets_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.user_wallets
    ADD CONSTRAINT user_wallets_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id);


--
-- Name: wallet_ledger wallet_ledger_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.wallet_ledger
    ADD CONSTRAINT wallet_ledger_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id);


--
-- PostgreSQL database dump complete
--

\unrestrict ErPrrZ3lgM2rcUUw8pzD6nLoOQljWypM3bnfOXrt8yeGmV8ts1O6ptQJHFv4B8S

