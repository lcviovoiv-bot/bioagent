"""Non-secret profile consistency checks at the trusted model broker.

The sandbox/controller never receives provider credentials. A shared profile
may constrain the existing fixed destination, but cannot broaden its allowlist.
"""
from __future__ import annotations

import math
import os
from urllib.parse import urlsplit


def validate_broker_profile(model: str, upstream: str, env=None) -> None:
    env = os.environ if env is None else env
    biomni = any(env.get(key, '').strip() for key in (
        'BIOMNI_LLM', 'BIOMNI_LLM_MODEL', 'BIOMNI_SOURCE', 'BIOMNI_CUSTOM_BASE_URL', 'BIOMNI_CUSTOM_API_KEY'))
    generic = not biomni and any(env.get(key, '').strip() for key in ('LLM_MODEL', 'LLM_BASE_URL', 'LLM_SOURCE', 'LLM_PROVIDER'))
    selected_model = ((env.get('BIOMNI_LLM') or env.get('BIOMNI_LLM_MODEL')) if biomni
                      else env.get('LLM_MODEL') if generic else env.get('DEEPSEEK_MODEL'))
    source = env.get('BIOMNI_SOURCE') if biomni else (env.get('LLM_SOURCE') or env.get('LLM_PROVIDER')) if generic else None
    base = env.get('BIOMNI_CUSTOM_BASE_URL') if biomni else env.get('LLM_BASE_URL') if generic else env.get('DEEPSEEK_BASE_URL')
    if selected_model and selected_model.strip() != model:
        raise ValueError('broker_model_profile_mismatch')
    if source and source.strip().lower() not in {'custom', 'openai-compatible', 'openai'}:
        raise ValueError('broker_model_profile_mismatch')
    if source and source.strip().lower() == 'openai' and not base:
        # The web client's explicit OpenAI profile defaults to api.openai.com,
        # which is not this broker's fixed DeepSeek destination.
        raise ValueError('broker_model_profile_mismatch')
    if (biomni or generic) and not selected_model:
        # Do not treat the chat's pinned Claude default as this broker's model.
        raise ValueError('broker_model_profile_mismatch')
    if base:
        parsed, approved = urlsplit(base), urlsplit(upstream)
        if (parsed.scheme != approved.scheme or parsed.hostname != approved.hostname
                or parsed.port not in (None, 443) or parsed.username or parsed.password or parsed.query or parsed.fragment
                or parsed.path.rstrip('/') not in {'', '/v1', '/chat/completions', '/v1/chat/completions'}):
            raise ValueError('broker_model_profile_mismatch')
    broker_temperature(env)


def broker_temperature(env=None):
    env = os.environ if env is None else env
    value = env.get('BIOMNI_TEMPERATURE', '').strip()
    if not value:
        return None
    try:
        result = float(value)
    except ValueError:
        raise ValueError('broker_model_profile_mismatch') from None
    if not math.isfinite(result) or not 0 <= result <= 2:
        raise ValueError('broker_model_profile_mismatch')
    return result
