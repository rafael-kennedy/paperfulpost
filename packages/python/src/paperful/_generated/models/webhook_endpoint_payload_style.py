from enum import StrEnum

class WebhookEndpointPayloadStyle(StrEnum):
    DOORBELL = "doorbell"
    RICH = "rich"

    def __str__(self) -> str:
        return str(self.value)
