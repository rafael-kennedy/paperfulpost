from enum import StrEnum

class WebhookEndpointCreatePayloadStyle(StrEnum):
    DOORBELL = "doorbell"
    RICH = "rich"

    def __str__(self) -> str:
        return str(self.value)
