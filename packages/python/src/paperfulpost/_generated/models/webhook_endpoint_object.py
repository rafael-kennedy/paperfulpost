from enum import Enum

class WebhookEndpointObject(str, Enum):
    WEBHOOK_ENDPOINT = "webhook_endpoint"

    def __str__(self) -> str:
        return str(self.value)
