from enum import Enum

class WebhookEndpointUpdatePayloadStyle(str, Enum):
    DOORBELL = "doorbell"
    RICH = "rich"

    def __str__(self) -> str:
        return str(self.value)
