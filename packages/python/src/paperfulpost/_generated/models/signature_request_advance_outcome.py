from enum import StrEnum

class SignatureRequestAdvanceOutcome(StrEnum):
    REFUSED = "refused"
    REJECTED = "rejected"
    SIGNED = "signed"

    def __str__(self) -> str:
        return str(self.value)
