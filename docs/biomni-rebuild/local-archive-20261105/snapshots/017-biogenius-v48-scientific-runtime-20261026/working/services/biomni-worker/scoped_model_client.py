"""Credential-free-provider A1 client for the durable run-scoped broker.

Only a run capability is held here. No SDK/provider retries, redirects, proxies,
custom destinations or arbitrary headers. Callers retaining a logical request
ID can replay its exact body against the broker's durable cached response.
"""
from __future__ import annotations

import json
import re
from typing import Any
from urllib.request import HTTPRedirectHandler, ProxyHandler, Request, build_opener
import uuid

from a1_control_adapter import A1ControlError, BrokerClientConfig


class _NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def _unique(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError
        result[key] = value
    return result


class ScopedModelClient:
    def __init__(self, config: BrokerClientConfig):
        from urllib.parse import urlsplit
        address = urlsplit(config.base_url)
        if (address.scheme != 'http' or address.hostname not in {'127.0.0.1', '::1'}
                or address.port is None or address.username is not None or address.password is not None
                or address.path != '/v1' or address.query or address.fragment
                or any(not isinstance(value, str) or not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9_-]{0,127}', value)
                       for value in (config.run_id, config.revision))
                or not isinstance(config.approved_input_hash, str) or not re.fullmatch(r'[0-9a-f]{64}', config.approved_input_hash)
                or not isinstance(config.token, str) or not re.fullmatch(r'[A-Za-z0-9_-]{40,512}', config.token)
                or not isinstance(config.model, str) or not re.fullmatch(r'deepseek-[a-z0-9][a-z0-9._-]{0,63}', config.model)):
            raise A1ControlError('a1_broker_run_scope_invalid')
        self.config = config
        self._url = f'{config.base_url}/approved-runs/{config.run_id}/revisions/{config.revision}/'

    def __repr__(self):
        return '<ScopedModelClient: private run capability>'

    def _send(self, suffix: str, body: bytes | None = None, request_id: str | None = None) -> bytes:
        headers = {'Authorization': 'Bearer ' + self.config.token, 'Content-Type': 'application/json'}
        if body is not None:
            if not isinstance(body, bytes) or len(body) > 65_536:
                raise A1ControlError('a1_broker_request_invalid')
            if not isinstance(request_id, str) or not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9_-]{0,127}', request_id):
                raise A1ControlError('a1_broker_request_id_required')
            headers['X-Biogenius-Request-Id'] = request_id
        request = Request(self._url + suffix, data=body, headers=headers, method='POST' if body is not None else 'GET')
        try:
            with build_opener(ProxyHandler({}), _NoRedirect()).open(request, timeout=90) as response:
                raw = response.read(1_048_577)
                if response.status != 200 or len(raw) > 1_048_576:
                    raise ValueError
                return raw
        except Exception:
            # No URL, response body, prompt, capability or automatic retry.
            raise A1ControlError('a1_broker_request_outcome_unavailable') from None

    def complete(self, body: bytes, request_id: str) -> dict:
        raw = self._send('chat/completions', body, request_id)
        try:
            value = json.loads(raw.decode('utf-8'), object_pairs_hook=_unique)
            if (value['model'] != self.config.model or len(value['choices']) != 1
                    or value['choices'][0]['message']['role'] != 'assistant'
                    or not isinstance(value['choices'][0]['message']['content'], str)):
                raise ValueError
            return value
        except (ValueError, TypeError, KeyError, UnicodeError):
            raise A1ControlError('a1_broker_response_invalid') from None

    def usage(self) -> dict:
        raw = self._send('usage')
        try:
            value = json.loads(raw.decode('utf-8'), object_pairs_hook=_unique)
            if (value['runId'], value['revision'], value['approvedInputHash'], value['model']) != (
                    self.config.run_id, self.config.revision, self.config.approved_input_hash, self.config.model):
                raise ValueError
            return value
        except (ValueError, TypeError, KeyError, UnicodeError):
            raise A1ControlError('a1_broker_usage_scope_invalid') from None


def create_scoped_llm(client: ScopedModelClient):
    """Use installed LangChain core, with no OpenAI SDK or implicit retries."""
    try:
        from langchain_core.language_models.chat_models import BaseChatModel
        from langchain_core.messages import AIMessage
        from langchain_core.outputs import ChatGeneration, ChatResult
        from pydantic import Field
    except ImportError:
        raise A1ControlError('a1_broker_llm_dependency_unavailable') from None

    class ScopedChatModel(BaseChatModel):
        transport: Any = Field(exclude=True, repr=False)

        @property
        def _llm_type(self):
            return 'biogenius-run-scoped-broker'

        @property
        def _identifying_params(self):
            config = self.transport.config
            return {'model': config.model, 'runId': config.run_id, 'revision': config.revision}

        def _generate(self, messages, stop=None, run_manager=None, **kwargs):
            if stop is not None or set(kwargs) - {'broker_request_id'}:
                raise A1ControlError('a1_broker_request_invalid')
            roles = {'human': 'user', 'system': 'system', 'ai': 'assistant'}
            chat = []
            for message in messages:
                if message.type not in roles or not isinstance(message.content, str):
                    raise A1ControlError('a1_broker_request_invalid')
                chat.append({'role': roles[message.type], 'content': message.content})
            payload = {'model': self.transport.config.model, 'messages': chat,
                       'max_tokens': 2048, 'stream': False, 'temperature': .7}
            request_id = kwargs.get('broker_request_id', str(uuid.uuid4()))
            value = self.transport.complete(json.dumps(payload, ensure_ascii=False, separators=(',', ':')).encode('utf-8'), request_id)
            message = AIMessage(content=value['choices'][0]['message']['content'])
            return ChatResult(generations=[ChatGeneration(message=message)], llm_output={'token_usage': value.get('usage')})

    return ScopedChatModel(transport=client, cache=False, verbose=False, disable_streaming=True)
