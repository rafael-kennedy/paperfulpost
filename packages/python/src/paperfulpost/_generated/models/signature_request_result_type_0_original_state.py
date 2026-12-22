from enum import Enum

class SignatureRequestResultType0OriginalState(str, Enum):
    DESTROYED = "destroyed"
    HELD = "held"
    PENDING = "pending"
    RELEASED = "released"

    def __str__(self) -> str:
        return str(self.value)
