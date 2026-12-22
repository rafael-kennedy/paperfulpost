from enum import Enum

class WebhookEndpointPayloadStyle(str, Enum):
    DOORBELL = "doorbell"
    RICH = "rich"

    def __str__(self) -> str:
        return str(self.value)
