from enum import Enum

class CustodyEventActor(str, Enum):
    ACCOUNT = "account"
    CARRIER = "carrier"
    STAFF = "staff"
    SYSTEM = "system"

    def __str__(self) -> str:
        return str(self.value)
