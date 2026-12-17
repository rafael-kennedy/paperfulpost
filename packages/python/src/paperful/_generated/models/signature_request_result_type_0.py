from __future__ import annotations

from collections.abc import Mapping
from typing import Any, TypeVar, BinaryIO, TextIO, TYPE_CHECKING, Generator

from attrs import define as _attrs_define
from attrs import field as _attrs_field

from ..types import UNSET, Unset

from ..models.signature_request_result_type_0_outcome import SignatureRequestResultType0Outcome
from typing import cast

if TYPE_CHECKING:
  from ..models.signature_request_result_type_0_original import SignatureRequestResultType0Original





T = TypeVar("T", bound="SignatureRequestResultType0")



@_attrs_define
class SignatureRequestResultType0:
    """ 
        Attributes:
            outcome (SignatureRequestResultType0Outcome):
            received_at (None | str):
            postmark (None):
            scan (None | str):
            receipt (None):
            original (SignatureRequestResultType0Original):
     """

    outcome: SignatureRequestResultType0Outcome
    received_at: None | str
    postmark: None
    scan: None | str
    receipt: None
    original: SignatureRequestResultType0Original
    additional_properties: dict[str, Any] = _attrs_field(init=False, factory=dict)





    def to_dict(self) -> dict[str, Any]:
        from ..models.signature_request_result_type_0_original import SignatureRequestResultType0Original # noqa: PLC0415
        outcome = self.outcome.value

        received_at: None | str
        received_at = self.received_at

        postmark = self.postmark

        scan: None | str
        scan = self.scan

        receipt = self.receipt

        original = self.original.to_dict()


        field_dict: dict[str, Any] = {}
        field_dict.update(self.additional_properties)
        field_dict.update({
            "outcome": outcome,
            "received_at": received_at,
            "postmark": postmark,
            "scan": scan,
            "receipt": receipt,
            "original": original,
        })

        return field_dict



    @classmethod
    def from_dict(cls: type[T], src_dict: Mapping[str, Any]) -> T:
        from ..models.signature_request_result_type_0_original import SignatureRequestResultType0Original # noqa: PLC0415
        d = dict(src_dict)
        outcome = SignatureRequestResultType0Outcome(d.pop("outcome"))




        def _parse_received_at(data: object) -> None | str:
            if data is None:
                return data
            return cast(None | str, data)

        received_at = _parse_received_at(d.pop("received_at"))


        postmark = d.pop("postmark")

        def _parse_scan(data: object) -> None | str:
            if data is None:
                return data
            return cast(None | str, data)

        scan = _parse_scan(d.pop("scan"))


        receipt = d.pop("receipt")

        original = SignatureRequestResultType0Original.from_dict(d.pop("original"))




        signature_request_result_type_0 = cls(
            outcome=outcome,
            received_at=received_at,
            postmark=postmark,
            scan=scan,
            receipt=receipt,
            original=original,
        )


        signature_request_result_type_0.additional_properties = d
        return signature_request_result_type_0

    @property
    def additional_keys(self) -> list[str]:
        return list(self.additional_properties.keys())

    def __getitem__(self, key: str) -> Any:
        return self.additional_properties[key]

    def __setitem__(self, key: str, value: Any) -> None:
        self.additional_properties[key] = value

    def __delitem__(self, key: str) -> None:
        del self.additional_properties[key]

    def __contains__(self, key: str) -> bool:
        return key in self.additional_properties
