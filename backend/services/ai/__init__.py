"""EduConnect AI: the student assistant (S-81..S-96, A-208).

groq_client          the model, called from the backend only
ai_permissions       who may ask, fixed refusals, AI error codes
student_data         the student's own records through fixed functions
knowledge_retriever  the app guide and the college's published knowledge sources
prompt_builder       the messages sent to the model (retrieved text fenced as data)
response_validator   checks on the answer outside the model
educonnect_ai        the chat flow, conversations, usage and settings
knowledge_service    admins' knowledge sources: upload, extract, de-duplicate, index
"""
