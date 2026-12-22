from enum import Enum

class SignatureRequestResultType0Outcome(str, Enum):
    REFUSED = "refused"
    REJECTED = "rejected"
    SIGNED = "signed"

    def __str__(self) -> str:
        return str(self.value)
