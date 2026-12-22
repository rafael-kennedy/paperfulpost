from enum import Enum

class SignatureRequestResultType0OriginalReleaseType0Status(str, Enum):
    CONFIRMED = "confirmed"
    MAILED = "mailed"
    PENDING = "pending"

    def __str__(self) -> str:
        return str(self.value)
