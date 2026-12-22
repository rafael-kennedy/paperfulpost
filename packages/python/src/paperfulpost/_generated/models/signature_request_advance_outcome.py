from enum import Enum

class SignatureRequestAdvanceOutcome(str, Enum):
    REFUSED = "refused"
    REJECTED = "rejected"
    SIGNED = "signed"

    def __str__(self) -> str:
        return str(self.value)
