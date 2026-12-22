from enum import StrEnum

class WebhookEndpointUpdateEnabledEventsItem(StrEnum):
    ACCOUNT_SUSPENDED = "account.suspended"
    BALANCE_LOW = "balance.low"
    ORIGINAL_DISPOSED = "original.disposed"
    SIGNATURE_REQUEST_CANCELED = "signature_request.canceled"
    SIGNATURE_REQUEST_COMPLETED = "signature_request.completed"
    SIGNATURE_REQUEST_CORRECTED = "signature_request.corrected"
    SIGNATURE_REQUEST_CREATED = "signature_request.created"
    SIGNATURE_REQUEST_EXPIRED = "signature_request.expired"
    SIGNATURE_REQUEST_REQUIRES_ACTION = "signature_request.requires_action"
    SIGNATURE_REQUEST_UPDATED = "signature_request.updated"
    VALUE_0 = "*"

    def __str__(self) -> str:
        return str(self.value)
