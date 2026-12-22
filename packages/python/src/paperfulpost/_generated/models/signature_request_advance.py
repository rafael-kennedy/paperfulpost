from __future__ import annotations

from collections.abc import Mapping
from typing import Any, TypeVar, BinaryIO, TextIO, TYPE_CHECKING, Generator

from attrs import define as _attrs_define
from attrs import field as _attrs_field

from ..types import UNSET, Unset

from ..models.signature_request_advance_outcome import SignatureRequestAdvanceOutcome
from ..models.signature_request_advance_status import SignatureRequestAdvanceStatus
from ..types import UNSET, Unset






T = TypeVar("T", bound="SignatureRequestAdvance")



@_attrs_define
class SignatureRequestAdvance:
    """ A later status. completed takes an outcome (default signed); processing defaults to received and canceled to
    by_staff; awaiting_signer and requires_action need a status_detail.

        Attributes:
            status (SignatureRequestAdvanceStatus):
            status_detail (str | Unset):
            outcome (SignatureRequestAdvanceOutcome | Unset):
     """

    status: SignatureRequestAdvanceStatus
    status_detail: str | Unset = UNSET
    outcome: SignatureRequestAdvanceOutcome | Unset = UNSET
    additional_properties: dict[str, Any] = _attrs_field(init=False, factory=dict)





    def to_dict(self) -> dict[str, Any]:
        status = self.status.value

        status_detail = self.status_detail

        outcome: str | Unset = UNSET
        if not isinstance(self.outcome, Unset):
            outcome = self.outcome.value



        field_dict: dict[str, Any] = {}
        field_dict.update(self.additional_properties)
        field_dict.update({
            "status": status,
        })
        if status_detail is not UNSET:
            field_dict["status_detail"] = status_detail
        if outcome is not UNSET:
            field_dict["outcome"] = outcome

        return field_dict



    @classmethod
    def from_dict(cls: type[T], src_dict: Mapping[str, Any]) -> T:
        d = dict(src_dict)
        status = SignatureRequestAdvanceStatus(d.pop("status"))




        status_detail = d.pop("status_detail", UNSET)

        _outcome = d.pop("outcome", UNSET)
        outcome: SignatureRequestAdvanceOutcome | Unset
        if isinstance(_outcome,  Unset):
            outcome = UNSET
        else:
            outcome = SignatureRequestAdvanceOutcome(_outcome)




        signature_request_advance = cls(
            status=status,
            status_detail=status_detail,
            outcome=outcome,
        )


        signature_request_advance.additional_properties = d
        return signature_request_advance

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
