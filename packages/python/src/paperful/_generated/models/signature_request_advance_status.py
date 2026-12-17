from enum import StrEnum

class SignatureRequestAdvanceStatus(StrEnum):
    AWAITING_SIGNER = "awaiting_signer"
    CANCELED = "canceled"
    COMPLETED = "completed"
    EXPIRED = "expired"
    PROCESSING = "processing"
    REQUIRES_ACTION = "requires_action"

    def __str__(self) -> str:
        return str(self.value)
