import asyncio,json,pathlib,sys,unittest
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[2]/'services'/'biomni-worker'))
from a1_guardian_model_llm import ModelTransport,AsyncModelTransport,create_guardian_llm,create_guardian_llm_async
import httpx

class RecordedIPCFixture:
    """Test-only stand-in at IPC boundary; never a provider implementation."""
    def __init__(self):self.requests=[]
    def invoke(self,body):
        self.requests.append(json.loads(body))
        return json.dumps(dict(id='test',object='chat.completion',created=1,model='deepseek-chat',choices=[dict(index=0,message=dict(role='assistant',content='fixture answer'),finish_reason='stop')],usage=dict(prompt_tokens=3,completion_tokens=2,total_tokens=5))).encode()

class TransportTests(unittest.TestCase):
    def test_routes_and_stream_fail_without_ipc(self):
        session=RecordedIPCFixture()
        with httpx.Client(transport=ModelTransport(session)) as client:
            for url,body in [('https://api.deepseek.com/chat/completions',b'{}'),('http://guardian.invalid/v1/chat/completions',b'{"stream":true}'),('http://guardian.invalid/v1/chat/completions',b'{"stream":false,"stream":false}')]:
                with self.assertRaises(RuntimeError):client.post(url,content=body)
        self.assertEqual(session.requests,[])
    def test_real_langchain_sync_and_stream(self):
        session=RecordedIPCFixture()
        with create_guardian_llm(session,model='deepseek-chat') as llm:
            self.assertEqual(llm.invoke('test').content,'fixture answer')
            self.assertEqual(''.join(message.content for message in llm.stream('test2')),'fixture answer')
            self.assertEqual(llm.max_retries,0)
        self.assertEqual(len(session.requests),2)
        self.assertTrue(all(request['stream'] is False for request in session.requests))
    def test_real_langchain_async(self):
        async def run():
            session=RecordedIPCFixture()
            async with create_guardian_llm_async(session,model='deepseek-chat') as llm:
                self.assertEqual((await llm.ainvoke('test')).content,'fixture answer')
                output=[message.content async for message in llm.astream('test2')]
                self.assertEqual(output,['fixture answer'])
            self.assertEqual(len(session.requests),2)
        asyncio.run(run())

if __name__=='__main__':unittest.main()
